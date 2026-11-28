"""Small tutor helpers behind the conversation buttons: translate a line, flag a mistake."""

from __future__ import annotations

import re
from functools import lru_cache

from pydantic import BaseModel, Field

from app.core.app_logger import get_logger
from app.core.config import settings
from app.services.language_helpers import get_iso639, get_language_name, get_native_language_name
from app.services.llm_adapter import LLMAdapter, LLMError, llm_adapter

logger = get_logger(__name__)

MAX_LINE_CHARS = 1000

_fast_llm: LLMAdapter | None = None

_THINK_BLOCK = re.compile(r"<think>.*?</think>", re.DOTALL)
_THINK_TAG = re.compile(r"</?think>")


def strip_reasoning(text: str) -> str:
    """Drop <think> blocks and any stray <think> or </think> tag from model output."""
    return _THINK_TAG.sub("", _THINK_BLOCK.sub("", text)).strip()


def tutor_llm() -> LLMAdapter:
    """The fast text model when FAST_LLM_BASE_URL is set, else the default adapter."""
    global _fast_llm
    if not settings.FAST_LLM_BASE_URL:
        return llm_adapter
    if _fast_llm is None:
        _fast_llm = LLMAdapter(base_url=settings.FAST_LLM_BASE_URL, model=settings.FAST_LLM_MODEL)
    return _fast_llm


class MistakeCorrection(BaseModel):
    corrected: str = Field(max_length=MAX_LINE_CHARS)
    note: str = Field(default="", max_length=300)


async def translate_line(text: str, *, target_language: str, native_language: str) -> str:
    """Translate one tutor line from the study language into the learner's native language."""
    prompt = (
        f"Translate the {get_language_name(target_language)} text the user sends into "
        f"{get_native_language_name(native_language)}. Answer with the translation only."
    )
    reply = await tutor_llm().chat(
        [{"role": "system", "content": prompt}, {"role": "user", "content": text}]
    )
    return strip_reasoning(str(reply))


async def correct_line(
    text: str, *, target_language: str, native_language: str
) -> MistakeCorrection:
    """Correct a line the learner flagged as a mistake."""
    prompt = (
        f"The learner wrote this {get_language_name(target_language)} sentence and says it "
        "holds a mistake. Return JSON with `corrected` (the sentence, corrected; the same "
        "sentence if it is already right) and `note` (one short explanation in "
        f"{get_native_language_name(native_language)})."
    )
    result = await tutor_llm().structured_output(
        [{"role": "system", "content": prompt}, {"role": "user", "content": text}],
        MistakeCorrection,
    )
    assert isinstance(result, MistakeCorrection)
    return MistakeCorrection(
        corrected=strip_reasoning(result.corrected), note=strip_reasoning(result.note)
    )


@lru_cache(maxsize=32)
def _detector(codes: tuple[str, ...]):
    """A lingua detector over the languages of the codes, or None when lingua lacks one."""
    from lingua import IsoCode639_1, LanguageDetectorBuilder

    try:
        isos = [getattr(IsoCode639_1, code.upper()) for code in codes]
    except AttributeError:
        return None
    return LanguageDetectorBuilder.from_iso_codes_639_1(*isos).build()


def is_language(text: str, *, code: str, study_code: str) -> bool:
    """Whether lingua reads the text as language `code`, against the study language and English.

    A language lingua does not know passes, because it cannot be checked.
    """
    from lingua import IsoCode639_1

    native = code.split("-")[0].lower()
    codes = tuple(dict.fromkeys([native, study_code.split("-")[0].lower(), "en"]))
    detector = _detector(codes) if len(codes) > 1 else None
    if detector is None:
        return True
    found = detector.detect_language_of(text)
    return found is not None and found.iso_code_639_1 == getattr(IsoCode639_1, native.upper())


async def translate_checked(
    text: str, *, target_language: str, native_language: str, llm: LLMAdapter | None = None
) -> str:
    """Translate a study line into the native language, or return "" after two wrong answers.

    Each answer is one fast-model call at temperature 0 and must read as the native language.
    """
    prompt = (
        f"Translate the {get_language_name(target_language)} text the user sends into "
        f"{get_native_language_name(native_language)}. Answer with the translation only."
    )
    messages = [{"role": "system", "content": prompt}, {"role": "user", "content": text}]
    for _ in range(2):
        try:
            reply = await (llm or tutor_llm()).chat(messages, temperature=0)
        except LLMError:
            logger.warning("[tutor] meaning translation failed")
            continue
        meaning = strip_reasoning(str(reply))
        if meaning and is_language(
            meaning, code=native_language, study_code=get_iso639(target_language)
        ):
            return meaning
    return ""
