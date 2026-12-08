"""Run with python -m unittest discover -s contract/v0 (requires jsonschema>=4.18)."""

import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).parent


def load(name):
    return json.loads((ROOT / name).read_text())


class ContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        schema = load("report.schema.json")
        Draft202012Validator.check_schema(schema)
        cls.validator = Draft202012Validator(schema)

    def test_valid_examples(self):
        for path in sorted((ROOT / "examples").glob("*.json")):
            with self.subTest(example=path.name):
                self.validator.validate(load(path))

    def test_completed_command_requires_invocation_expectation_and_observation(self):
        for field in ("command", "expected", "observed"):
            with self.subTest(field=field):
                report = load("examples/passing.json")
                check = report["checks"][0]
                del (check["operation"] if field == "command" else check)[field]
                self.assertFalse(self.validator.is_valid(report))

    def test_a_zero_observation_is_valid_and_distinct_from_missing(self):
        report = load("examples/mismatch.json")
        report["checks"][-1]["observed"] = 0
        self.validator.validate(report)
        del report["checks"][-1]["observed"]
        self.assertFalse(self.validator.is_valid(report))

    def test_unchecked_claim_needs_an_explanation(self):
        report = load("examples/external.json")
        claim = report["claims"][0]
        claim["checkIds"] = []
        self.validator.validate(report)
        del claim["gap"]
        self.assertFalse(self.validator.is_valid(report))
