"""
Jev Client — OpenCode Console → TypeSafe System One API wrapper
===============================================================

OpenCode Console (https://opencode.ai) এর মাধ্যমে TypeSafe Jev মডেল call করার
lightweight HTTP wrapper।

Endpoint : https://opencode.ai/inference/systemone/v1/systemone
Model    : jev-1.13-free  (free, no cost)
Auth     : OpenCode Console API key (OPENCODE_API_KEY)

Supported question types:
  - choice : একটি নির্দিষ্ট option বেছে নেয়
  - noul   : yes/no probability (0.0 – 1.0)
  - score  : rubric-based score

Usage:
    from Cnpi_RAG.utils.jev_client import jev_choice, jev_noul, is_jev_enabled

    if is_jev_enabled():
        result = jev_choice(
            state="user query text",
            question="Which retrieval path should be used?",
            criteria={
                "sql_query": "Structured SQL for specific DB lookups",
                "sql_retrieve": "Semantic search from internal knowledge base",
                "web_search": "External internet search",
                "hybrid": "Multiple independent intents needing different paths",
                "no_path": "No retrieval needed; LLM can answer directly",
            }
        )
        # result = {"choice": "sql_retrieve", "confidence": 0.91, "probabilities": {...}}
"""

import os
import requests
from dotenv import load_dotenv

load_dotenv()

# ===========================================================================
# Config
# ===========================================================================

_ENDPOINT = "https://opencode.ai/inference/systemone/v1/systemone"
_DEFAULT_MODEL = "jev-1.13-free"
_TIMEOUT = 10  # seconds


def is_jev_enabled() -> bool:
    """USE_JEV=true হলে True, অন্যথায় False।"""
    return os.getenv("USE_JEV", "false").strip().lower() == "true"


def _get_api_key() -> str:
    key = os.getenv("OPENCODE_API_KEY", "").strip()
    if not key:
        raise ValueError(
            "OPENCODE_API_KEY not set. Add it to .env or set USE_JEV=false to use LLM instead."
        )
    return key


def _call(payload: dict) -> dict:
    """Raw POST to TypeSafe /v1/systemone."""
    api_key = _get_api_key()
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    response = requests.post(_ENDPOINT, json=payload, headers=headers, timeout=_TIMEOUT)
    response.raise_for_status()
    return response.json()


# ===========================================================================
# Public helpers
# ===========================================================================

def jev_choice(
    state: str,
    question: str,
    criteria: dict[str, str],
    model: str = _DEFAULT_MODEL,
) -> dict:
    """
    Jev Choice: criteria থেকে সবচেয়ে মানানসই একটি option বেছে নেয়।

    Returns:
        {
            "choice": "option_name",
            "confidence": 0.91,
            "probabilities": {"option_name": 0.91, ...}
        }

    Raises:
        requests.HTTPError  — API error
        ValueError          — TYPESAFE_API_KEY missing
    """
    payload = {
        "model": model,
        "state": state,
        "questions": {
            "decision": {
                "type": "choice",
                "instructions": question,
                "criteria": criteria,
            }
        },
    }
    data = _call(payload)
    answer = data["answers"]["decision"]
    return {
        "choice": answer["choice"],
        "confidence": answer.get("confidence", 0.0),
        "probabilities": answer.get("probabilities", {}),
    }


def jev_noul(
    state: str,
    question: str,
    criteria: dict | None = None,
    model: str = _DEFAULT_MODEL,
) -> float:
    """
    Jev Noul: yes/no probability (0.0 = definitely no, 1.0 = definitely yes)।

    Parameters:
        state    : বিচার করার content
        question : yes/no প্রশ্ন বা statement
        criteria : {"true": "...", "false": "..."} — optional clarification

    Returns:
        float — P(true), 0.0 to 1.0

    Raises:
        requests.HTTPError  — API error
        ValueError          — TYPESAFE_API_KEY missing
    """
    question_payload: dict = {"type": "noul", "instructions": question}
    if criteria:
        question_payload["criteria"] = criteria

    payload = {
        "model": model,
        "state": state,
        "questions": {"verdict": question_payload},
    }
    data = _call(payload)
    return float(data["answers"]["verdict"]["noul"])


def jev_score(
    state: str,
    question: str,
    levels: list[str],
    model: str = _DEFAULT_MODEL,
) -> dict:
    """
    Jev Score: rubric levels এর বিপরীতে একটি numeric score দেয়।

    Returns:
        {
            "score": 1.7,
            "confidence": 0.55,
            "probabilities": {"0": 0.1, "1": 0.1, "2": 0.8}
        }
    """
    payload = {
        "model": model,
        "state": state,
        "questions": {
            "rating": {
                "type": "score",
                "instructions": question,
                "criteria": levels,
            }
        },
    }
    data = _call(payload)
    answer = data["answers"]["rating"]
    return {
        "score": answer["score"],
        "confidence": answer.get("confidence", 0.0),
        "probabilities": answer.get("probabilities", {}),
    }


# ===========================================================================
# CLI test
# ===========================================================================

if __name__ == "__main__":
    print(f"Jev enabled: {is_jev_enabled()}")

    if not is_jev_enabled():
        print("Set USE_JEV=true in .env to test.")
    else:
        test_state = "CNPI এর principal কে?"
        result = jev_choice(
            state=test_state,
            question="Which retrieval path should handle this query?",
            criteria={
                "sql_query": "Latest notices or class captain information",
                "sql_retrieve": "General CNPI institutional knowledge",
                "web_search": "External or current internet information",
                "hybrid": "Multiple independent intents requiring different sources",
                "no_path": "No retrieval needed; LLM answers directly",
            },
        )
        print("Choice result:", result)
