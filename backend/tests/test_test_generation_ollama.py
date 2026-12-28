"""Full generation with the real model and sandbox. Slow, so it only runs on request:

    set TESTGEN_LIVE=1        (PowerShell: $env:TESTGEN_LIVE = "1")
    pytest -s tests/test_test_generation_ollama.py
"""
import json
import os
from collections import Counter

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
    "rotate": (
        Question(
            title="Rotate array",
            problem_statement="Rotate the array to the right by K steps and print it.",
            input_format="The first line has N. The second line has N space-separated integers. "
            "The third line has K.",
            output_format="N space-separated integers.",
            constraints_text="1 <= N <= 10000\n-1000 <= A[i] <= 1000\n0 <= K <= 100000",
        ),
        QuestionSolution(
            language="python",
            source_code="n = int(input())\na = input().split()\nk = int(input()) % n\n"
            "print(*(a[n - k:] + a[:n - k]))",
        ),
        [("5\n1 2 3 4 5\n2", "4 5 1 2 3")],
    ),
    "two_sum": (
        Question(
            title="Two sum",
            problem_statement="Print the positions (from 0) of the two different elements whose "
            "sum is the target.",
            input_format="The first line has N. The second line has N space-separated integers. "
            "The third line has the target.",
            output_format="Two positions i j with i < j",
            constraints_text="2 <= N <= 10000\n-10^8 <= A[i] <= 10^8\n-10^8 <= target <= 10^8\n"
            "Exactly one valid pair exists.",
        ),
        QuestionSolution(
            language="cpp",
            source_code="#include <bits/stdc++.h>\nusing namespace std;\nint main(){int n,t;cin>>n;"
            "vector<int>a(n);for(int&x:a)cin>>x;cin>>t;map<int,int>m;for(int i=0;i<n;i++){"
            'if(m.count(t-a[i])){cout<<m[t-a[i]]<<" "<<i;return 0;}m[a[i]]=i;}cout<<"-1 -1";}',
        ),
        [("4\n2 7 11 15\n9", "0 1")],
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
    if name == "two_sum" and pipeline.counter and not pipeline.has_uncounted_inputs:
        for test in tests:
            _, *values, target = map(int, test.input_data.split())
            seen, pairs = Counter(), 0
            for value in values:
                pairs += seen[target - value]
                seen[value] += 1
            assert pairs == 1, test.input_data[:200]
    if name == "largest" and not pipeline.needs_attention:
        for test in tests:
            count, *values = map(int, test.input_data.split())
            assert 1 <= count <= 1000 and len(values) == count
            assert all(abs(value) <= 10**9 for value in values)
