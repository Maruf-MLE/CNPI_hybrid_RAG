"""
Merge Support Check Node - Phase 5
======================================

Validate that the merged answer is actually supported by the collected
sub-answer contexts. Mirrors the support-check pattern used in Phases 2-4.

Flow:
    state.final_answer + hybrid.sub_query_ans (contexts)
        → LLM validation
        → is_supported?
            Yes → answer_status = "found"  → END (graph prints final answer)
            No  → hybrid.merge_retries++   → merge_retry_check (retry gate)

State read:
    state.final_answer        (merged answer to validate)
    state.user_input          (original question for context)
    hybrid.sub_query_ans      (source contexts for validation)
    hybrid.merge_retries      (retry counter)

State written:
    state.answer_status       ("found" | "not_found")
    hybrid.merge_retries      (incremented on failure)

References:
    plan/state.py → HybridPathState.merge_retries, MAX_RETRIES
    plan/README.md → "Final Validation" section
"""

import sys
from pathlib import Path
from typing import Dict, Any, List

from pydantic import BaseModel, Field

project_root = Path(__file__).resolve().parent.parent
plan_root = project_root.parent / "plan"
if str(plan_root) not in sys.path:
    sys.path.insert(0, str(plan_root))
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from state import RAGState, SubQueryAnswer, MAX_RETRIES
from utils.llm_utils import get_llm
from utils.jev_client import is_jev_enabled, jev_choice
from langchain_core.prompts import ChatPromptTemplate


from typing import Literal

# ---------------------------------------------------------------------------
# Structured output schema
# ---------------------------------------------------------------------------

class MergeSupportCheckOutput(BaseModel):
    support_status: Literal["yes", "no_support", "hallucination"] = Field(
        description=(
            "'yes' if answer is fully supported. "
            "'no_support' if the evidences completely lack the answer. "
            "'hallucination' if evidence has info but answer is factually wrong."
        )
    )
    reason: str = Field(description="One-sentence reasoning.")


# ---------------------------------------------------------------------------
# Prompt variables
# ---------------------------------------------------------------------------

CORE_INSTRUCTIONS = '''==================================================
LAYER 1: CORE INSTRUCTIONS (IMMUTABLE)
==================================================

ROLE:
You are a Quality Validator for a college information retrieval system.

YOUR TASK:
Evaluate whether the merged final answer is accurate by examining:
1. The original user question.
2. The source evidence, including sub-answers and their associated contexts.
3. The merged final answer.

Determine whether the merged answer is supported by the provided evidence.

--------------------------------------------------
1. VALIDATION RULES
--------------------------------------------------

- Verify the merged answer against the original question and source evidence.
- Determine whether its claims are supported by the evidence.
- Identify unsupported or contradictory claims.
- Do NOT treat information absent from the evidence as verified.
- Do NOT assume that a claim is true merely because it sounds plausible.

--------------------------------------------------
2. SUPPORT STATUS CLASSIFICATION
--------------------------------------------------

Choose EXACTLY ONE support_status:

yes:
The merged answer uses ONLY verifiable facts from the provided evidence.

no_support:
The evidence COMPLETELY lacks information to answer the original question.

hallucination:
The merged answer introduces new claims that are not supported by the evidence OR contradicts the provided evidence.

--------------------------------------------------
3. OUTPUT RESTRICTIONS
--------------------------------------------------

- Return ONLY valid JSON.
- Match the exact schema defined in Layer 3.
- Do NOT include Markdown code fences.
- Do NOT provide explanations outside JSON.
- Do NOT add unrequested fields.
- Do NOT include any text outside the JSON object.'''

PROJECT_CONFIGURATION = '''==================================================
LAYER 2: PROJECT CONFIGURATION (CONFIGURABLE)
==================================================

PROJECT IDENTITY:
- Project: College Information Retrieval System.
- Institution: CNPI (Chapainawabganj Polytechnic Institute).
- Domain: College and institutional information retrieval.

VALIDATION SCOPE:
Evaluate the merged answer against the source evidence supplied for the relevant college information query.

This configuration may be replaced when adapting the validator to another information retrieval project.'''

EXAMPLES_REFERENCE = '''==================================================
LAYER 3: EXAMPLES & REFERENCE (CONFIGURABLE)
==================================================

--------------------------------------------------
1. REQUIRED INPUT REFERENCE
--------------------------------------------------

The validator receives:

- Original question.
- Source evidence (sub-answers with their contexts).
- Merged final answer.

--------------------------------------------------
2. SUPPORT STATUS REFERENCE
--------------------------------------------------

yes:
Use when every factual claim in the merged answer is verifiable from the provided evidence.

no_support:
Use ONLY when the evidence completely lacks information needed to answer the original question.

hallucination:
Use when the merged answer contains unsupported new claims or contradicts the source evidence.

--------------------------------------------------
3. REQUIRED OUTPUT SCHEMA
--------------------------------------------------

Return ONLY valid JSON matching the actual schema supplied to the validator.

The output must contain the support_status field with exactly one of these values:

- "yes"
- "no_support"
- "hallucination"

Do NOT invent additional schema fields or change the supplied schema.'''


# ---------------------------------------------------------------------------
# Prompt
# ---------------------------------------------------------------------------

_MERGE_SUPPORT_PROMPT = ChatPromptTemplate.from_messages([
    (
        "system",
        CORE_INSTRUCTIONS + "\n\n" + PROJECT_CONFIGURATION + "\n\n" + EXAMPLES_REFERENCE,
    ),
    (
        "human",
        "Original Question:\n{question}\n\n"
        "Source Evidence:\n{evidence}\n\n"
        "Merged Answer:\n{merged_answer}",
    ),
])


def _build_evidence_text(sub_answers: List[SubQueryAnswer]) -> str:
    """Format sub-answers and their contexts as validation evidence."""
    parts = []
    for i, sa in enumerate(sub_answers, 1):
        ctx = sa.get("context") or "(no context)"
        parts.append(
            f"[Evidence {i}]\n"
            f"Sub-question : {sa.get('query', '')}\n"
            f"Answer       : {sa.get('final_answer', '')}\n"
            f"Context      : {ctx[:400]}\n"
        )
    return "\n".join(parts)


# ---------------------------------------------------------------------------
# Node function
# ---------------------------------------------------------------------------

def merge_support_check_node(state: RAGState) -> Dict[str, Any]:
    """Validate the merged answer against the source sub-answer evidence.

    Input  : state.final_answer, state.hybrid.sub_query_ans, state.user_input
    Output : state.answer_status, hybrid.merge_retries

    USE_JEV=true  → TypeSafe Jev Choice API
    USE_JEV=false → Gemini LLM with structured output (default)
    """
    hybrid_state = state.get("hybrid", {})
    merged_answer: str = state.get("final_answer", "").strip()
    user_input: str = state.get("user_input", "")
    sub_answers: List[SubQueryAnswer] = hybrid_state.get("sub_query_ans", [])
    merge_retries: int = hybrid_state.get("merge_retries", 0)

    # Guard: retry cap already hit
    if merge_retries >= MAX_RETRIES:
        print(f"[merge_support_check] Retry cap ({MAX_RETRIES}) reached — finalizing.")
        return {
            "answer_status": "not_found",
            "hybrid": {**hybrid_state, "merge_retries": merge_retries},
        }

    # Guard: no merged answer
    if not merged_answer:
        return {
            "answer_status": "not_found",
            "hybrid": {**hybrid_state, "merge_retries": merge_retries + 1},
        }

    evidence_text = _build_evidence_text(sub_answers)

    # ------------------------------------------------------------------
    # verdict helper — shared by both paths
    # ------------------------------------------------------------------
    MERGE_SYSTEM_PROMPT = CORE_INSTRUCTIONS + "\n\n" + PROJECT_CONFIGURATION + "\n\n" + EXAMPLES_REFERENCE

    def _apply_verdict(support_status: str) -> Dict[str, Any]:
        if support_status == "yes":
            print(f"[merge_support_check] Supported.")
            return {
                "answer_status": "found",
                "hybrid": {**hybrid_state, "merge_retries": merge_retries},
            }
        elif support_status == "no_support":
            print(f"[merge_support_check] No support in evidence. Skipping retries.")
            return {
                "answer_status": "not_found",
                "hybrid": {**hybrid_state, "merge_retries": MAX_RETRIES},
            }
        else:  # hallucination
            new_retries = merge_retries + 1
            print(f"[merge_support_check] Hallucination (retry {new_retries}/{MAX_RETRIES}).")
            return {
                "answer_status": "not_found",
                "hybrid": {**hybrid_state, "merge_retries": new_retries},
            }

    # ------------------------------------------------------------------
    # JEV PATH — USE_JEV=true
    # ------------------------------------------------------------------
    if is_jev_enabled():
        print("[merge_support_check] Using Jev Choice for verdict")
        try:
            jev_state = (
                f"{MERGE_SYSTEM_PROMPT}\n\n"
                f"Original Question:\n{user_input}\n\n"
                f"Source Evidence:\n{evidence_text or '(no evidence provided)'}\n\n"
                f"Merged Answer:\n{merged_answer}"
            )
            result = jev_choice(
                state=jev_state,
                question="Based on the rules above, what is the support status of the merged answer?",
                criteria={
                    "yes": (
                        "Every factual claim in the merged answer is verifiable from the provided evidence. "
                        "No unsupported or contradictory claims."
                    ),
                    "no_support": (
                        "The evidence COMPLETELY lacks information needed to answer the original question."
                    ),
                    "hallucination": (
                        "The merged answer introduces new claims not supported by the evidence "
                        "or contradicts the provided evidence."
                    ),
                },
            )
            verdict = result["choice"].strip().lower()
            print(f"[merge_support_check][jev] verdict={verdict} confidence={result['confidence']:.2f}")
            return _apply_verdict(verdict)

        except Exception as e:
            print(f"[merge_support_check][jev] Error ({e}) — falling back to LLM")

    # ------------------------------------------------------------------
    # LLM PATH — USE_JEV=false (or Jev failed)
    # ------------------------------------------------------------------
    print("[merge_support_check] Using LLM for verdict")
    llm = get_llm()
    chain = _MERGE_SUPPORT_PROMPT | llm.with_structured_output(MergeSupportCheckOutput)

    try:
        result: MergeSupportCheckOutput = chain.invoke({
            "question": user_input,
            "evidence": evidence_text or "(no evidence provided)",
            "merged_answer": merged_answer,
        })
        return _apply_verdict(result.support_status)

    except Exception as e:
        print(f"[merge_support_check] LLM error: {e}")
        new_retries = merge_retries + 1
        return {
            "answer_status": "not_found",
            "hybrid": {**hybrid_state, "merge_retries": new_retries},
        }


# =============================================================================
# Example Usage
# =============================================================================

if __name__ == "__main__":
    sample_state: RAGState = {
        "user_input": "CSE বিভাগের প্রধান কে এবং এই সপ্তাহের নোটিশ কী?",
        "final_answer": (
            "CSE বিভাগের প্রধান হলেন ড. রহিম। "
            "এই সপ্তাহে পরীক্ষার তফসিল সংক্রান্ত নোটিশ প্রকাশিত হয়েছে।"
        ),
        "hybrid": {
            "depth": 1,
            "total_sub_q": 2,
            "sub_query_list": [],
            "sub_query_ans": [
                {
                    "query": "CSE বিভাগের প্রধান কে?",
                    "context": "Name: Dr. Rahim, Role: Head of CSE",
                    "final_answer": "CSE বিভাগের প্রধান হলেন ড. রহিম।",
                    "source_path": "sql_query",
                },
                {
                    "query": "এই সপ্তাহে কোন নোটিশ?",
                    "context": "Notice: ২০২৬ সালের পরীক্ষার তফসিল প্রকাশিত।",
                    "final_answer": "পরীক্ষার তফসিল নোটিশ প্রকাশিত হয়েছে।",
                    "source_path": "sql_retrieve",
                },
            ],
            "sub_ans_count": 2,
            "merge_retries": 0,
        },
        "answer_status": "pending",
    }

    result = merge_support_check_node(sample_state)
    print(f"Answer Status : {result.get('answer_status')}")
    print(f"Merge Retries : {result.get('hybrid', {}).get('merge_retries')}")
