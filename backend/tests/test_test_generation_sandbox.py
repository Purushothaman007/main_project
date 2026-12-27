"""The generation pipeline against the real Docker sandbox. The LLM is still a fake."""
import pytest

from app.models.question import Question, QuestionSolution
from app.models.question_test_case import QuestionTestCase
from app.schemas.execute import ExecutionStatus
from app.services import grading_service
from app.services import test_generation_service as testgen
from app.services.docker_service import docker_service
from app.services.sandbox_session import CompilationError, SandboxSession
from tests.testgen_helpers import FakeLLM

pytestmark = pytest.mark.skipif(not docker_service.is_reachable(), reason="Docker is not running")

SOLUTIONS = {
    "python": "n=int(input())\nprint(sum(map(int,input().split())))",
    "cpp": "#include <iostream>\nint main(){int n,s=0,x;std::cin>>n;while(n--){std::cin>>x;s+=x;}std::cout<<s<<std::endl;}",
    "java": "import java.util.*;public class Main{public static void main(String[] a){Scanner c=new Scanner(System.in);int n=c.nextInt(),s=0;while(n-->0)s+=c.nextInt();System.out.println(s);}}",
}


@pytest.mark.parametrize("language", SOLUTIONS)
def test_pipeline_in_real_sandbox(language, monkeypatch):
    monkeypatch.setattr(testgen, "chat_json", FakeLLM())
    pipeline = testgen.Pipeline(
        Question(title="Sum", problem_statement="Sum", constraints_text="1 <= n <= 50"),
        QuestionSolution(language=language, source_code=SOLUTIONS[language]),
        [("2\n1 2", "3")],
        seed=1,
        on_progress=lambda **_: None,
    )
    tests = pipeline.run()
    assert len(tests) >= 20 and not pipeline.needs_attention
    for test in tests:
        assert int(test.expected_output) == sum(map(int, test.input_data.split()[1:]))


@pytest.mark.parametrize("language", SOLUTIONS)
def test_grading_in_real_sandbox(language):
    tests = [
        QuestionTestCase(input_data="2\n1 2", expected_output="3 ", weight=1, is_sample=True),
        QuestionTestCase(input_data="1\n7", expected_output="8", weight=3, is_sample=False),
    ]
    outcomes = grading_service.run_tests(language, SOLUTIONS[language], tests)
    assert outcomes == ["passed", "wrong answer"]
    score, report = grading_service.build_report(tests, outcomes, 20)
    assert (float(score), report["passed"], report["total"]) == (5, 1, 2)
    if language != "python":
        assert grading_service.run_tests(language, "oops", tests) == ["compilation error"] * 2


def test_session_limits_and_recovery():
    source = """
import socket, sys
mode = input()
if mode == "loop":
    while True: pass
if mode == "flood":
    while True: print("x" * 1000)
if mode == "memory":
    x = bytearray(400 * 1024 * 1024)
if mode == "network":
    socket.create_connection(("1.1.1.1", 53), timeout=1)
print("ok")
"""
    with SandboxSession("python", source, timeout_sec=2) as session:
        assert session.run("loop\n").status == ExecutionStatus.TIME_LIMIT_EXCEEDED
        assert session.run("flood\n").status == ExecutionStatus.OUTPUT_LIMIT_EXCEEDED
        assert session.run("memory\n").status in (
            ExecutionStatus.MEMORY_LIMIT_EXCEEDED,
            ExecutionStatus.RUNTIME_ERROR,
        )
        assert session.run("network\n").status == ExecutionStatus.RUNTIME_ERROR
        result = session.run("fine\n")
        assert result.ok and result.stdout == "ok\n"
        container_id = session._container.id
    remaining = docker_service.client.containers.list(all=True)
    assert container_id not in [c.id for c in remaining]


def test_compile_error_is_reported():
    with pytest.raises(CompilationError):
        with SandboxSession("cpp", "int main( {"):
            pass
