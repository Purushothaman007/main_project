"""Full generation with the real model and sandbox. Slow, so it only runs on request:

    set TESTGEN_LIVE=1        (PowerShell: $env:TESTGEN_LIVE = "1")
    pytest -s tests/test_test_generation_ollama.py
"""
import json
import os

import pytest

from app.models.question import Question, QuestionSolution
from app.services import test_generation_service as testgen

pytestmark = pytest.mark.skipif(not os.getenv("TESTGEN_LIVE"), reason="Set TESTGEN_LIVE=1 to run")

CASES = {
    "largest": (
        Question(
            title="Largest element",
            problem_statement="Print the largest of N integers.",
            input_format="The first line has N. The second line has N space-separated integers.",
            output_format="One integer.",
            constraints_text="1 <= N <= 1000\n-10^9 <= A[i] <= 10^9",
        ),
        QuestionSolution(
            language="cpp",
            source_code="#include <bits/stdc++.h>\nusing namespace std;\nint main(){int n;cin>>n;"
            "long long m=LLONG_MIN,x;while(n--){cin>>x;m=max(m,x);}cout<<m<<endl;}",
        ),
        [("5\n3 9 2 7 1", "9")],
    ),
    "palindrome": (
        Question(
            title="Palindrome check",
            problem_statement="Print YES if the string is a palindrome, otherwise NO.",
            input_format="A single line with the string S.",
            output_format="YES or NO",
            constraints_text="1 <= |S| <= 100\nS contains only lowercase English letters.",
        ),
        QuestionSolution(
            language="python", source_code="s = input()\nprint('YES' if s == s[::-1] else 'NO')"
        ),
        [("madam", "YES"), ("hello", "NO")],
    ),
}


@pytest.mark.parametrize("name", CASES)
def test_live_generation(name):
    question, solution, samples = CASES[name]
    pipeline = testgen.Pipeline(
        question, solution, samples, seed=42, on_progress=lambda **values: print(values)
    )
    tests = pipeline.run()
    print(json.dumps(pipeline.report.as_dict(), indent=2))
    for test in tests:
        print(test.category, repr(test.input_data[:60]), "->", test.expected_output[:40])
    assert len(tests) >= 10
    if name == "largest" and not pipeline.needs_attention:
        for test in tests:
            count, *values = map(int, test.input_data.split())
            assert 1 <= count <= 1000 and len(values) == count
            assert all(abs(value) <= 10**9 for value in values)
