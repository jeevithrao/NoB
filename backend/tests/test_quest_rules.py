"""Pure rule tests; also runnable without the DB via unittest discover."""
import unittest
from uuid import uuid4

from pydantic import ValidationError
from app.services.quests import HistoricalReference, QuestDefinition, QuestSubmission, evaluate_submission, stamp_progress, validate_quest_set


class QuestRulesTests(unittest.TestCase):
    def setUp(self):
        self.stop = uuid4()
        self.quiz = QuestDefinition(id=uuid4(), stop_id=self.stop, kind="quiz", prompt="Find the correct detail", choices=["One", "Two"], correct_option_index=1)
        self.observation = QuestDefinition(id=uuid4(), stop_id=self.stop, kind="observation", prompt="Notice the doorway")
        self.photo = QuestDefinition(id=uuid4(), stop_id=self.stop, kind="photo", prompt="Take a photo")

    def test_correct_and_incorrect_answers(self):
        self.assertEqual(evaluate_submission(self.quiz, QuestSubmission(action="complete", choice_index=1)), "completed")
        self.assertIsNone(evaluate_submission(self.quiz, QuestSubmission(action="complete", choice_index=0)))
        with self.assertRaises(ValueError):
            evaluate_submission(self.quiz, QuestSubmission(action="complete", choice_index=99))

    def test_no_answer_leak(self):
        data = self.quiz.walker_data()
        self.assertNotIn("correct_option_index", data)
        self.assertEqual(data["choices"], ["One", "Two"])

    def test_validation(self):
        for patch in ({"choices": ["One"]}, {"choices": ["One", "one"]}, {"correct_option_index": 2}, {"prompt": "  "}, {"kind": "observation"}):
            with self.assertRaises(ValidationError):
                QuestDefinition.model_validate(self.quiz.model_dump() | patch)
        with self.assertRaises(ValidationError):
            QuestSubmission(action="skip", acknowledged=True)
        with self.assertRaises(ValidationError):
            QuestSubmission(action="complete", choice_index=True)

    def test_stop_and_unique_check(self):
        validate_quest_set([self.quiz, self.observation], {self.stop})
        for quests, stops in (([self.quiz, self.quiz], {self.stop}), ([self.quiz], {uuid4()})):
            with self.assertRaises(ValueError):
                validate_quest_set(quests, stops)
        with self.assertRaises(ValueError):
            validate_quest_set([self.quiz] * 101, {self.stop})

    def test_photo_fails_closed(self):
        for kind in ("photo", "historical_photo"):
            photo = QuestDefinition.model_validate(self.photo.model_dump() | {"kind": kind})
            with self.assertRaises(ValueError):
                evaluate_submission(photo, QuestSubmission(action="complete", acknowledged=True))
            self.assertEqual(evaluate_submission(photo, QuestSubmission(action="skip")), "skipped")

    def test_historical_reference_provenance(self):
        data = dict(image_id=uuid4(),title="Archive image",era="c. 1920",credit="Test creator",
                    source_url="https://example.test/archive",rights="cc_by",rights_note="CC BY 4.0; resized")
        ref = HistoricalReference(**data)
        for bad in ("http://example.test", "javascript:alert(1)", "https://user:password@example.test"):
            with self.assertRaises(ValidationError):
                HistoricalReference(**(data | {"source_url":bad}))
        with self.assertRaises(ValidationError):
            HistoricalReference(**(data | {"rights":"unknown"}))
        with self.assertRaises(ValidationError):
            QuestDefinition.model_validate(self.photo.model_dump() | {"historical_reference":ref})
        historical = QuestDefinition.model_validate(self.photo.model_dump() | {"kind":"historical_photo","historical_reference":ref})
        self.assertEqual(historical.walker_data()["historical_reference"]["credit"], "Test creator")
        with self.assertRaises(ValueError):
            evaluate_submission(historical, QuestSubmission(action="complete", acknowledged=True))

    def test_observation_is_self_attested(self):
        self.assertEqual(evaluate_submission(self.observation, QuestSubmission(action="complete", acknowledged=True)), "completed")
        with self.assertRaises(ValueError):
            evaluate_submission(self.observation, QuestSubmission(action="complete"))

    def test_progress_and_skip(self):
        quests = [self.quiz, self.observation]
        result = stamp_progress(quests, {self.observation.id: "completed", self.quiz.id: "skipped"})
        self.assertEqual(result, {"total": 2, "completed": 1, "skipped": 1, "revealed_quest_ids": [str(self.observation.id)], "stamp_unlocked": False})
        both = stamp_progress(quests, {self.observation.id: "completed", self.quiz.id: "completed"})
        self.assertTrue(both["stamp_unlocked"])
        self.assertEqual(both["revealed_quest_ids"], [str(self.quiz.id), str(self.observation.id)])
        self.assertFalse(stamp_progress([], {})["stamp_unlocked"])
        with self.assertRaises(ValueError):
            stamp_progress(quests, {uuid4(): "completed"})
        with self.assertRaises(ValueError):
            stamp_progress(quests, {self.quiz.id: "invalid"})


if __name__ == "__main__":
    unittest.main()
