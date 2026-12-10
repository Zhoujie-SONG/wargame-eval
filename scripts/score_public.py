"""Score public multiple-choice questions. Uses only the three supplied input files.

Coverage is the fraction of question IDs with a submitted prediction, including
invalid answers. Accuracy always uses the full question count as denominator.
"""

import argparse
import json
import re
from pathlib import Path


WEIGHTS = {"L2_main": 0.35, "L3_main": 0.35, "L1_sub": 0.15, "L2_sub": 0.15}
QUESTION_TYPES = {"single_choice", "multiple_choice"}


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"重复的 JSON 字段或题号：{key}")
        result[key] = value
    return result


def load_json(path, *, predictions=False):
    text = path.read_text(encoding="utf-8-sig")
    try:
        # A prediction array is ordinary JSON. Otherwise each nonblank line
        # is a single prediction, including a one-line or empty JSONL file.
        if predictions and not text.lstrip().startswith("["):
            return [json.loads(line, object_pairs_hook=unique_fields)
                    for line in text.splitlines() if line.strip()]
        return json.loads(text, object_pairs_hook=unique_fields)
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc


def index_questions_or_predictions(rows, description):
    if not isinstance(rows, list):
        raise ValueError(f"{description}必须为列表")
    indexed = {}
    for row in rows:
        qid = row.get("question_id") if isinstance(row, dict) else None
        if not isinstance(qid, str) or not qid.strip():
            raise ValueError(f"{description}含有缺失或无效的 question_id")
        if qid in indexed:
            raise ValueError(f"{description}含重复题号：{qid}")
        indexed[qid] = row
    return indexed


def validate_question(qid, question, answer):
    dimension = question.get("dimension")
    if not isinstance(dimension, str) or dimension not in WEIGHTS:
        raise ValueError(f"{qid}: 无效的 dimension")
    question_type = question.get("question_type")
    if not isinstance(question_type, str) or question_type not in QUESTION_TYPES:
        raise ValueError(f"{qid}: 无效的 question_type")
    options = question.get("options")
    if (not isinstance(options, list) or not options
            or not all(isinstance(label, str) and re.fullmatch(r"[A-H]", label) for label in options)
            or len(set(options)) != len(options)):
        raise ValueError(f"{qid}: options 须为不重复的大写字母列表")
    if (not isinstance(answer, list) or not answer
            or not all(isinstance(label, str) and label in options for label in answer)
            or len(set(answer)) != len(answer)
            or (question_type == "single_choice" and len(answer) != 1)):
        raise ValueError(f"{qid}: 答案键与题目选项或题型不符")


def parse_prediction(raw, question):
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        value = json.loads(text)
    except ValueError:
        pass
    else:
        if isinstance(value, dict):
            value = value.get("answer", value.get("final_answer"))
        if isinstance(value, list) and all(isinstance(v, str) and re.fullmatch("[A-H]", v.strip().upper()) for v in value):
            text = ",".join(value)
        elif isinstance(value, str):
            text = value
        else:
            return None
    text = text.strip().upper()
    if not re.fullmatch(r"[A-H](?:[\s,，、;；]*[A-H])*", text):
        return None
    labels = re.findall(r"[A-H]", text)
    selected = set(labels)
    if len(selected) != len(labels) or not selected.issubset(question["options"]):
        return None
    if question["question_type"] == "single_choice" and len(selected) != 1:
        return None
    return selected


def score_public(questions, answers, predictions):
    questions = index_questions_or_predictions(questions, "题目清单")
    predictions = index_questions_or_predictions(predictions, "预测清单")
    if not isinstance(answers, dict) or answers.keys() != questions.keys():
        raise ValueError("答案键必须恰好覆盖题目清单的所有题号")
    unknown = predictions.keys() - questions.keys()
    if unknown:
        raise ValueError(f"预测含题目清单以外的题号：{', '.join(sorted(unknown))}")

    dimensions = {key: {"weight": weight, "total": 0, "submitted": 0, "correct": 0}
                  for key, weight in WEIGHTS.items()}
    wrong_questions = []
    for qid, question in questions.items():
        expected = answers[qid]
        validate_question(qid, question, expected)
        dimension = question["dimension"]
        counts = dimensions[dimension]
        counts["total"] += 1
        prediction = predictions.get(qid)
        raw = None
        if prediction is None:
            reason = "missing"
        else:
            counts["submitted"] += 1
            raw = prediction.get("answer")
            selected = parse_prediction(raw, question)
            if selected == set(expected):
                counts["correct"] += 1
                continue
            reason = "invalid" if selected is None else "incorrect"
        wrong_questions.append({"question_id": qid, "dimension": dimension, "reason": reason,
                                "prediction": raw, "expected": expected})

    for counts in dimensions.values():
        total = counts["total"]
        counts["coverage"] = counts["submitted"] / total if total else None
        counts["accuracy"] = counts["correct"] / total if total else None
    total = len(questions)
    correct = sum(counts["correct"] for counts in dimensions.values())
    weighted_score = 100 * sum(counts["weight"] * (counts["accuracy"] or 0)
                               for counts in dimensions.values())
    return {"total": total, "submitted": len(predictions), "correct": correct,
            "coverage": len(predictions) / total if total else None,
            "overall_accuracy": correct / total if total else 0,
            "weighted_score": weighted_score, "dimensions": dimensions,
            "wrong_questions": wrong_questions}


def main():
    parser = argparse.ArgumentParser(description="公开题本地评分，覆盖率按已提交题号数计算。")
    parser.add_argument("--questions", type=Path, required=True, help="公开题目 JSON 列表")
    parser.add_argument("--answers", type=Path, required=True, help="题号到正确选项列表的 JSON 对照表")
    parser.add_argument("--predictions", type=Path, required=True, help="预测 JSON 列表或 JSONL，每条包含 question_id 和 answer")
    parser.add_argument("--output", type=Path, help="保存评分 JSON 的路径，省略时输出到标准输出")
    args = parser.parse_args()
    try:
        result = score_public(load_json(args.questions), load_json(args.answers),
                              load_json(args.predictions, predictions=True))
        output = json.dumps(result, ensure_ascii=False, indent=2)
        if args.output:
            if args.output.resolve() in {p.resolve() for p in (args.questions, args.answers, args.predictions)}:
                raise ValueError("--output 不能覆盖输入文件")
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(output + "\n", encoding="utf-8")
        else:
            print(output)
    except (ValueError, OSError) as exc:
        parser.exit(2, f"评分失败：{exc}\n")


if __name__ == "__main__":
    main()
