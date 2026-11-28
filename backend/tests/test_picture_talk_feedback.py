"""Picture talk feedback buttons: the endpoint, the flashcards and the next scene."""

from __future__ import annotations

from unittest.mock import AsyncMock

from sqlalchemy import select

from app.models.flashcard import Flashcard
from app.models.mistake import Mistake
from app.services import picture_talk
from tests.conftest import make_study_plan
from tests.test_picture_talk import _draft_mock, _scene, plan  # noqa: F401


def _body(
    plan, action: str, study: str = "Le chat dort.", meaning: str = "El gato duerme.", scene_id=1
):
    return {
        "plan_id": plan.id,
        "action": action,
        "study_line": study,
        "meaning": meaning,
        "scene_id": scene_id,
    }


def _chat(monkeypatch, *replies: str) -> AsyncMock:
    mock = AsyncMock(side_effect=list(replies) or ["Le chat dort."])
    monkeypatch.setattr(picture_talk.llm_adapter, "chat", mock)
    return mock


async def test_dont_understand_logs_the_meaning_and_returns_a_simpler_line(
    client, db_session, test_user, plan, monkeypatch
):
    _, headers = test_user
    chat = _chat(monkeypatch, "Le chat dort.\nNATIVE: El gato duerme.\n")
    await _scene(db_session, plan)

    response = await client.post(
        "/api/tutor/feedback",
        headers=headers,
        json=_body(plan, "dont_understand", study="Le félin sommeille paisiblement."),
    )

    assert response.json() == {"status": "logged", "reaction": ["Le chat dort."]}
    system = chat.call_args.args[0][0]["content"]
    assert "simpler" in system and "A cat" in system
    mistake = (await db_session.execute(select(Mistake))).scalar_one()
    assert mistake.original == "El gato duerme."
    card = await db_session.get(Flashcard, mistake.flashcard_id)
    assert card is not None and card.source == "mistake"


async def test_got_wrong_logs_both_sides_and_returns_the_model_answer(
    client, db_session, test_user, plan, monkeypatch
):
    _, headers = test_user
    chat = _chat(monkeypatch, "Le chat dort sur le canapé.")

    response = await client.post(
        "/api/tutor/feedback", headers=headers, json=_body(plan, "got_wrong")
    )

    assert response.json() == {"status": "logged", "reaction": ["Le chat dort sur le canapé."]}
    assert "model answer" in chat.call_args.args[0][0]["content"]
    mistake = (await db_session.execute(select(Mistake))).scalar_one()
    assert (mistake.original, mistake.corrected) == ("El gato duerme.", "Le chat dort.")


async def test_got_it_grades_an_existing_card_and_logs_nothing(
    client, db_session, test_user, plan, monkeypatch
):
    _, headers = test_user
    chat = _chat(monkeypatch, "x")
    await client.post("/api/tutor/feedback", headers=headers, json=_body(plan, "got_wrong"))
    mistake = (await db_session.execute(select(Mistake))).scalar_one()
    card = await db_session.get(Flashcard, mistake.flashcard_id)
    await db_session.refresh(card)
    before = card.repetitions
    chat.reset_mock()

    response = await client.post(
        "/api/tutor/feedback", headers=headers, json=_body(plan, "got_it")
    )

    assert response.json() == {"status": "graded", "reaction": []}
    chat.assert_not_called()
    await db_session.refresh(card)
    await db_session.refresh(mistake)
    assert card.repetitions == before + 1
    assert mistake.occurrences == 1
    assert len((await db_session.execute(select(Flashcard))).scalars().all()) == 1


async def test_got_it_without_a_card_logs_nothing(client, db_session, test_user, plan):
    _, headers = test_user

    response = await client.post(
        "/api/tutor/feedback", headers=headers, json=_body(plan, "got_it")
    )

    assert response.json() == {"status": "no_card", "reaction": []}
    assert (await db_session.execute(select(Mistake))).first() is None
    assert (await db_session.execute(select(Flashcard))).first() is None


async def test_repeat_press_adds_no_second_card(client, db_session, test_user, plan, monkeypatch):
    _, headers = test_user
    chat = _chat(monkeypatch, "Le chat.", "Le chat.")
    body = _body(plan, "dont_understand")

    first = await client.post("/api/tutor/feedback", headers=headers, json=body)
    second = await client.post("/api/tutor/feedback", headers=headers, json=body)

    assert first.json()["status"] == "logged"
    assert second.json() == {"status": "duplicate", "reaction": []}
    assert chat.call_count == 1
    mistake = (await db_session.execute(select(Mistake))).scalar_one()
    await db_session.refresh(mistake)
    assert mistake.occurrences == 1
    assert len((await db_session.execute(select(Flashcard))).scalars().all()) == 1


async def test_a_repeated_line_in_a_new_scene_logs_again(
    client, db_session, test_user, plan, monkeypatch
):
    _, headers = test_user
    _chat(monkeypatch, "Le chat.", "Le chat.", "Le chat.")

    same, next_scene = _body(plan, "got_wrong"), _body(plan, "got_wrong", scene_id=2)
    first = await client.post("/api/tutor/feedback", headers=headers, json=same)
    again = await client.post("/api/tutor/feedback", headers=headers, json=same)
    other = await client.post("/api/tutor/feedback", headers=headers, json=next_scene)

    assert [r.json()["status"] for r in (first, again, other)] == [
        "logged",
        "duplicate",
        "logged",
    ]


async def test_another_action_on_the_same_line_still_logs(
    client, db_session, test_user, plan, monkeypatch
):
    _, headers = test_user
    _chat(monkeypatch, "Le chat.", "Le chat dort.")

    await client.post("/api/tutor/feedback", headers=headers, json=_body(plan, "dont_understand"))
    second = await client.post(
        "/api/tutor/feedback", headers=headers, json=_body(plan, "got_wrong")
    )

    assert second.json()["status"] == "logged"
    mistake = (await db_session.execute(select(Mistake))).scalar_one()
    await db_session.refresh(mistake)
    assert mistake.occurrences == 2
    assert len((await db_session.execute(select(Flashcard))).scalars().all()) == 1


async def test_feedback_requires_an_owned_plan(
    client, db_session, test_user, admin_user, monkeypatch
):
    _, headers = test_user
    _chat(monkeypatch)
    foreign = await make_study_plan(
        db_session, user_id=admin_user[0].id, target_language="fr-FR", cefr_level="A1"
    )
    await db_session.commit()

    denied = await client.post(
        "/api/tutor/feedback", headers=headers, json=_body(foreign, "got_wrong")
    )
    anonymous = await client.post("/api/tutor/feedback", json=_body(foreign, "got_wrong"))

    assert denied.status_code == 404
    assert anonymous.status_code == 401
    assert (await db_session.execute(select(Mistake))).first() is None


async def test_a_failed_reaction_still_logs_the_press(
    client, db_session, test_user, plan, monkeypatch
):
    _, headers = test_user
    monkeypatch.setattr(
        picture_talk.llm_adapter, "chat", AsyncMock(side_effect=picture_talk.LLMError("down"))
    )

    response = await client.post(
        "/api/tutor/feedback", headers=headers, json=_body(plan, "got_wrong")
    )

    assert response.json() == {"status": "logged", "reaction": []}
    assert (await db_session.execute(select(Mistake))).scalar_one() is not None


async def test_logged_line_reaches_the_next_scene_prompt(
    client, db_session, test_user, plan, monkeypatch
):
    _, headers = test_user
    _chat(monkeypatch, "Le chat.")
    draft = _draft_mock(monkeypatch)
    await client.post(
        "/api/tutor/feedback",
        headers=headers,
        json=_body(plan, "got_wrong", study="Le chat dort sur le canapé."),
    )

    await client.post("/api/picture-talk/scenes", headers=headers, json={"study_plan_id": plan.id})

    prompt = draft.call_args.args[0][0]["content"]
    assert "Le chat dort sur le canapé." in prompt


async def test_feedback_press_reaches_the_scene_tutor_as_a_learner_message() -> None:
    from tests.test_picture_talk import FakeWS, _chat as picture_chat, _finish, _pipeline

    pipeline, _, _ = _pipeline()
    pipeline.llm.chat = picture_chat("Le chat dort.")
    ws = FakeWS()

    await pipeline.handle_feedback_press(ws, "dont_understand", "Le chat dort sur le canapé.")
    await _finish(pipeline)

    messages = pipeline.llm.chat.call_args.args[0]
    assert messages[-1] == {
        "role": "user",
        "content": "I don't understand: Le chat dort sur le canapé.",
    }
    assert any(m["type"] == "turn_complete" for m in ws.json_messages())


async def test_feedback_press_with_an_unknown_action_is_refused() -> None:
    from tests.test_picture_talk import FakeWS, _pipeline

    pipeline, _, _ = _pipeline()
    ws = FakeWS()

    await pipeline.handle_feedback_press(ws, "nope", "Le chat.")

    assert ws.json_messages()[-1]["code"] == "feedback_press_unknown"
    assert pipeline.current_task is None
