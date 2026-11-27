"""
Web Search Support Check Node - Phase 4
==========================================

Validate whether the generated web-search answer is actually supported by
the collected web context. Implements the same retry/support pattern used in
Phase 2 (sql_query_support_check) and Phase 3 (sql_retrieve_support_check).

Flow:
    web_search.final_answer + web_search.context
        → LLM validation
        → is_supported?
            Yes → finalize (answer_status="found", top-level final_answer updated)
            No  → increment retry_count (graph routes back to web_search_docs / response)

Retry cap: MAX_RETRIES (3) — defined in state.py.

State written:
    web_search.final_answer  (may be replaced with "not found" message on exhaustion)
    web_search.retry_count   (incremented on failure)
    answer_status            (top-level: "found" | "not_found")
    final_answer             (top-level: copied from web_search.final_answer on success)
"""

import sys
from pathlib import Path
from typing import Dict, Any

from pydantic import BaseModel, Field

project_root = Path(__file__).resolve().parent.parent
plan_root = project_root.parent / "plan"
if str(plan_root) not in sys.path:
    sys.path.insert(0, str(plan_root))
if str(project_root) not in sys.path:
    sys.path.insert(0, str(project_root))

from state import RAGState, MAX_RETRIES
from utils.llm_utils import get_llm
from utils.jev_client import is_jev_enabled, jev_choice
from langchain_core.prompts import ChatPromptTemplate


from typing import Literal

# ---------------------------------------------------------------------------
# Structured output schema
# ---------------------------------------------------------------------------

class WebSupportCheckOutput(BaseModel):
    support_status: Literal["yes", "no_support", "hallucination"] = Field(
        description=(
            "'yes' if answer is supported. "
            "'no_support' if the context completely lacks the required info. "
            "'hallucination' if context has info but answer is factually wrong."
        )
    )
    reason: str = Field(description="One-sentence reasoning for the decision.")


# ---------------------------------------------------------------------------
# Prompt Components
# ---------------------------------------------------------------------------

CORE_INSTRUCTIONS = """==================================================
LAYER 1: CORE INSTRUCTIONS (IMMUTABLE)
==================================================

ROLE:
You are a factual accuracy validator.

TASK:
Given a question, web-search context, and generated answer, determine whether the answer is ACTUALLY SUPPORTED by the provided context.

SUPPORT STATUS DECISION RULES:

1. yes
Use when the answer's facts, dates, or names are present in the context.

2. no_support
Use when the web-search context contains NO relevant information to answer the question.

3. hallucination
Use when the context contains relevant information, but the generated answer is incorrect or contains made-up information.

OUTPUT RULE:
- Return ONLY valid JSON matching the specified schema.
- Do not include explanations, Markdown, or text outside the JSON."""

PROJECT_CONFIGURATION = """==================================================
LAYER 2: PROJECT CONFIGURATION (CONFIGURABLE)
==================================================

INPUT SOURCES:
- Question
- Web-search context
- Generated answer

VALIDATION DOMAIN:
Factual support verification using web-search context.

OUTPUT SCHEMA:
[Insert the required JSON schema here.]"""

EXAMPLES_REFERENCE = """==================================================
LAYER 3: EXAMPLES & REFERENCE (CONFIGURABLE)
==================================================

SUPPORT STATUS REFERENCE:

| Status | Meaning |
|---|---|
| yes | The answer uses facts, dates, or names present in the context. |
| no_support | The context has no relevant information to answer the question. |
| hallucination | The context has relevant information, but the answer is wrong or made up. |"""

WEB_SEARCH_SUPPORT_CHECK_SYSTEM_PROMPT = f"{CORE_INSTRUCTIONS}\n\n{PROJECT_CONFIGURATION}\n\n{EXAMPLES_REFERENCE}"

_SUPPORT_CHECK_PROMPT = ChatPromptTemplate.from_messages([
    (
        "system",
        WEB_SEARCH_SUPPORT_CHECK_SYSTEM_PROMPT,
    ),
    (
        "human",
        "Question: {question}\n\nWeb Context:\n{context}\n\nGenerated Answer:\n{answer}",
    ),
])


# ---------------------------------------------------------------------------
# Node function
# ---------------------------------------------------------------------------

def web_search_support_check_node(state: RAGState) -> Dict[str, Any]:
    """Validate web-search answer quality and handle retry logic.

    Input  : state.web_search.{final_answer, context, retry_count}, state.user_input
    Output : state.web_search.{final_answer, retry_count},
             state.answer_status, state.final_answer (top-level, on success)

    USE_JEV=true  → TypeSafe Jev Choice API
    USE_JEV=false → Gemini LLM with structured output (default)
    """
    web_search_state = state.get("web_search", {})
    user_input = state.get("user_input", "")
    answer = web_search_state.get("final_answer", "").strip()
    context = web_search_state.get("context", "").strip()
    retry_count = web_search_state.get("retry_count", 0)

    # Guard: nothing to validate
    if not answer:
        return {
            "web_search": {
                **web_search_state,
                "final_answer": (
                    "ওয়েব সার্চ থেকে কোনো উত্তর তৈরি হয়নি।"
                    if any(ord(c) > 127 for c in user_input)
                    else "No answer was generated from web search."
                ),
                "retry_count": retry_count,
            },
            "answer_status": "not_found",
        }

    # Guard: retry cap exceeded
    if retry_count >= MAX_RETRIES:
        return {
            "web_search": {
                **web_search_state,
                "final_answer": (
                    "একাধিক চেষ্টার পরেও ওয়েব থেকে নির্ভরযোগ্য উত্তর পাওয়া যায়নি। "
                    "অনুগ্রহ করে প্রশ্নটি পরিবর্তন করে আবার চেষ্টা করুন।"
                    if any(ord(c) > 127 for c in user_input)
                    else (
                        "A reliable answer could not be found via web search after "
                        f"{MAX_RETRIES} attempts. Please rephrase your question."
                    )
                ),
                "retry_count": retry_count,
            },
            "answer_status": "not_found",
        }

    # ------------------------------------------------------------------
    # verdict helper — shared by both paths
    # ------------------------------------------------------------------
    def _apply_verdict(support_status: str) -> Dict[str, Any]:
        if support_status == "yes":
            return {
                "web_search": {
                    **web_search_state,
                    "final_answer": answer,
                    "retry_count": retry_count,
                },
                "final_answer": answer,
                "answer_status": "found",
            }
        elif support_status == "no_support":
            print("[web_search_support_check] No support in context. Skipping retries.")
            return {
                "web_search": {
                    **web_search_state,
                    "retry_count": MAX_RETRIES,
                    "final_answer": "",
                },
                "answer_status": "not_found",
            }
        else:  # hallucination
            new_retry = retry_count + 1
            print(f"[web_search_support_check] Hallucination detected (retry {new_retry}/{MAX_RETRIES}).")
            return {
                "web_search": {
                    **web_search_state,
                    "retry_count": new_retry,
                    "final_answer": "",
                },
                "answer_status": "not_found",
            }

    # ------------------------------------------------------------------
    # JEV PATH — USE_JEV=true
    # ------------------------------------------------------------------
    if is_jev_enabled():
        print("[web_search_support_check] Using Jev Choice for verdict")
        try:
            jev_state = (
                f"{WEB_SEARCH_SUPPORT_CHECK_SYSTEM_PROMPT}\n\n"
                f"Question: {user_input}\n\n"
                f"Web Context:\n{context or '(no context available)'}\n\n"
                f"Generated Answer:\n{answer}"
            )
            result = jev_choice(
                state=jev_state,
                question="Based on the rules above, what is the support status of this answer?",
                criteria={
                    "yes": (
                        "The answer's facts, dates, or names are present in the web-search context "
                        "and the answer is factually accurate."
                    ),
                    "no_support": (
                        "The web-search context contains NO relevant information to answer the question."
                    ),
                    "hallucination": (
                        "The context contains relevant information but the generated answer "
                        "is incorrect or contains made-up information."
                    ),
                },
            )
            verdict = result["choice"].strip().lower()
            print(f"[web_search_support_check][jev] verdict={verdict} confidence={result['confidence']:.2f}")
            return _apply_verdict(verdict)

        except Exception as e:
            print(f"[web_search_support_check][jev] Error ({e}) — falling back to LLM")

    # ------------------------------------------------------------------
    # LLM PATH — USE_JEV=false (or Jev failed)
    # ------------------------------------------------------------------
    print("[web_search_support_check] Using LLM for verdict")
    llm = get_llm()
    chain = _SUPPORT_CHECK_PROMPT | llm.with_structured_output(WebSupportCheckOutput)

    try:
        result: WebSupportCheckOutput = chain.invoke({
            "question": user_input,
            "context": context or "(no context available)",
            "answer": answer,
        })
        return _apply_verdict(result.support_status)

    except Exception as e:
        print(f"[web_search_support_check] LLM validation error: {e}")
        new_retry = retry_count + 1
        if new_retry >= MAX_RETRIES:
            return {
                "web_search": {
                    **web_search_state,
                    "retry_count": new_retry,
                    "final_answer": (
                        f"যাচাইকরণে সমস্যা হয়েছে ({e})। অনুগ্রহ করে আবার চেষ্টা করুন।"
                        if any(ord(c) > 127 for c in user_input)
                        else f"Validation error: {e}. Please try again."
                    ),
                },
                "answer_status": "not_found",
            }
        return {
            "web_search": {
                **web_search_state,
                "retry_count": new_retry,
                "final_answer": "",
            },
            "answer_status": "not_found",
        }


# =============================================================================
# Example Usage
# =============================================================================

if __name__ == "__main__":
    sample_state = {
        "user_input": "CNPI কলেজে কম্পিউটার বিভাগ আছে কি?",
        "web_search": {
            "rewritten_query": "CNPI college CSE department Bangladesh",
            "context": (
                "[Result 1] Title: CNPI – Wikipedia\n"
                "Snippet: CNPI offers Computer Science and Engineering (CSE) diploma programs."
            ),
            "final_answer": (
                "হ্যাঁ, CNPI কলেজে কম্পিউটার সায়েন্স অ্যান্ড ইঞ্জিনিয়ারিং (CSE) বিভাগ আছে।"
            ),
            "retry_count": 0,
        },
    }

    result = web_search_support_check_node(sample_state)
    print("Support Check Result:")
    print(f"  answer_status : {result.get('answer_status')}")
    print(f"  final_answer  : {result.get('web_search', {}).get('final_answer')}")
    print(f"  retry_count   : {result.get('web_search', {}).get('retry_count')}")
