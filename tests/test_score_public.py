import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "score_public.py"
spec = importlib.util.spec_from_file_location("score_public", SCRIPT)
scorer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scorer)


def question(qid, dimension="L2_main", kind="single_choice"):
    return {"question_id": qid, "question_type": kind, "options": ["A", "B", "C"],
            "dimension": dimension}


def prediction(qid, answer):
    return {"question_id": qid, "answer": answer}


class PublicScoringTests(unittest.TestCase):
    def test_hand_calculated_score_coverage_and_error_reasons(self):
        questions = [question("a"), question("b"), question("c", "L3_main", "multiple_choice"),
                     question("d", "L1_sub"), question("e", "L1_sub")]
        answers = {"a": ["A"], "b": ["B"], "c": ["A", "C"], "d": ["A"], "e": ["B"]}
        predictions = [prediction("e", "C"), prediction("d", "A,B"),
                       prediction("c", "c, a"), prediction("a", "A")]
        result = scorer.score_public(questions, answers, predictions)
        # 35 * 1/2 + 35 * 1/1 + 15 * 0/2 + 0 from the absent fourth dimension.
        self.assertAlmostEqual(result["weighted_score"], 52.5)
        self.assertEqual(result["overall_accuracy"], 2 / 5)
        self.assertEqual(result["coverage"], 4 / 5)
        self.assertEqual(result["submitted"], 4)
        self.assertEqual(result["dimensions"]["L2_main"]["coverage"], 0.5)
        self.assertEqual(result["dimensions"]["L1_sub"]["coverage"], 1.0)
        self.assertIsNone(result["dimensions"]["L2_sub"]["accuracy"])
        self.assertIsNone(result["dimensions"]["L2_sub"]["coverage"])
        wrong = {item["question_id"]: item["reason"] for item in result["wrong_questions"]}
        self.assertEqual(wrong, {"b": "missing", "d": "invalid", "e": "incorrect"})

    def test_four_dimension_weights_and_partial_multiselect(self):
        for dimension, points in [("L2_main", 35), ("L3_main", 35), ("L1_sub", 15), ("L2_sub", 15)]:
            with self.subTest(dimension=dimension):
                questions = [question("x", dimension, "multiple_choice")]
                answers = {"x": ["A", "C"]}
                self.assertAlmostEqual(scorer.score_public(questions, answers, [prediction("x", "C,A")])["weighted_score"], points)
                for output, reason in [("A", "incorrect"), ("B,A,C", "incorrect"),
                                       ("AA", "invalid"), ("D", "invalid"), ("", "invalid"),
                                       (None, "invalid"), (["A", "C"], "invalid")]:
                    result = scorer.score_public(questions, answers, [prediction("x", output)])
                    self.assertEqual(result["weighted_score"], 0)
                    self.assertEqual(result["wrong_questions"][0]["reason"], reason)

    def test_rejects_duplicate_or_unrelated_ids_and_damaged_answer_keys(self):
        questions = [question("one")]
        for items, answers, predictions in [
            (questions * 2, {"one": ["A"]}, []),
            (questions, {"one": ["A"]}, [prediction("one", "A")] * 2),
            (questions, {"one": ["A"]}, [prediction("other", "A")]),
            (questions, {}, []), (questions, {"one": ["A"], "other": ["B"]}, []),
            (questions, {"one": "A"}, []), (questions, {"one": []}, []),
            (questions, {"one": ["A", "A"]}, []), (questions, {"one": ["D"]}, []),
            (questions, {"one": ["A", "B"]}, []),
            ([question("one", "unknown")], {"one": ["A"]}, []),
        ]:
            with self.subTest(items=items, answers=answers, predictions=predictions):
                with self.assertRaises(ValueError):
                    scorer.score_public(items, answers, predictions)

    def test_cli_json_jsonl_file_output_and_duplicate_json_keys(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            questions = root / "questions.json"
            answers = root / "answers.json"
            guesses = root / "guesses"
            output = root / "report.json"
            questions.write_text(json.dumps([question("one"), question("two")]), encoding="utf-8")
            answers.write_text('{"one":["A"],"two":["B"]}', encoding="utf-8")
            entries = [prediction("one", "A"), prediction("two", "B")]
            command = [sys.executable, str(SCRIPT), "--questions", str(questions), "--answers", str(answers),
                       "--predictions", str(guesses)]
            guesses.write_text(json.dumps(entries, indent=2), encoding="utf-8-sig")
            array_result = json.loads(subprocess.check_output(command))
            guesses.write_text("\n".join(map(json.dumps, entries)), encoding="utf-8")
            subprocess.run(command + ["--output", str(output)], check=True)
            self.assertEqual(json.loads(output.read_text(encoding="utf-8")), array_result)
            self.assertEqual(array_result["weighted_score"], 35)
            answers.write_text('{"one":["C"],"one":["A"],"two":["B"]}', encoding="utf-8")
            invalid = subprocess.run(command, capture_output=True)
            self.assertEqual(invalid.returncode, 2)
            self.assertEqual(invalid.stdout, b"")
            self.assertNotIn(b"Traceback", invalid.stderr)


if __name__ == "__main__":
    unittest.main()
