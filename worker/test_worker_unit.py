import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from code import scan_images_ollama
from code.content_scanner import ContentScanner, OllamaContentScanner, StubContentScanner, build_scanner, ollama_model, ollama_url
from code.handle_issue_created import handle_issue_created, load_issue_files
from code.issue_api import IssueApi, IssueBackendApi
from code.main import RabbitMQClient
from code import main as worker_main


@pytest.mark.parametrize(("override", "host", "expected"), [
    ("http://unit/chat", "ignored", "http://unit/chat"),
    (None, "https://unit/", "https://unit/api/chat"),
    (None, "http://unit/", "http://unit/api/chat"),
    (None, "unit:1234", "http://unit:1234/api/chat"),
    (None, None, "http://localhost:11434/api/chat"),
])
def test_configured_url(monkeypatch, override, host, expected):
    for key, value in (("OLLAMA_API_URL", override), ("OLLAMA_HOST", host)):
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)
    assert ollama_url() == expected


@pytest.mark.parametrize(("stub", "skip", "expected"), [
    ("TRUE", "false", True), ("false", "true", False),
    ("", "true", False), (None, "true", False), (None, "false", None),
])
def test_configured_scanner(monkeypatch, stub, skip, expected):
    monkeypatch.setenv("SKIP_LLM", skip)
    if stub is None:
        monkeypatch.delenv("CONTENT_SCANNER_STUB", raising=False)
    else:
        monkeypatch.setenv("CONTENT_SCANNER_STUB", stub)
    scanner = build_scanner()
    if expected is None:
        assert isinstance(scanner, OllamaContentScanner)
    else:
        assert isinstance(scanner, StubContentScanner)
        assert asyncio.run(scanner.scan({}, [])) == {"verified": expected, "message": "" if expected else "stub"}


@pytest.fixture
def http_stub(monkeypatch):
    session = MagicMock()
    session_factory = MagicMock()
    session_factory.return_value.__aenter__.return_value = session
    client = MagicMock()
    response = MagicMock()
    response.json = AsyncMock()
    for method in (client.get, client.put, client.post):
        method.return_value.__aenter__.return_value = response
    monkeypatch.setattr("aiohttp.ClientSession", session_factory)
    monkeypatch.setattr("aiohttp_retry.RetryClient", MagicMock(return_value=client))
    return session_factory, client, response


@pytest.mark.parametrize(("timeout", "total", "verified"), [(None, 10, True), ("120", 120, False)])
def test_ollama_posts_image_and_applies_timeout(monkeypatch, http_stub, timeout, total, verified):
    monkeypatch.delenv("OLLAMA_TIMEOUT_SECONDS", raising=False)
    monkeypatch.setenv("OLLAMA_API_URL", "http://unit/chat")
    monkeypatch.setenv("OLLAMA_MODEL", "unit-model")
    if timeout is not None:
        monkeypatch.setenv("OLLAMA_TIMEOUT_SECONDS", timeout)
    session_factory, client, response = http_stub
    response.json.return_value = {"message": {"content": json.dumps({"verified": verified, "message": " details "})}}
    assert asyncio.run(OllamaContentScanner().scan({"issueId": 7}, [b"x"])) == {"verified": verified, "message": "details"}
    assert session_factory.call_args.kwargs["timeout"].total == total
    assert client.post.call_args.args == ("http://unit/chat",)
    payload = json.loads(client.post.call_args.kwargs["data"])
    assert payload["model"] == "unit-model"
    assert payload["messages"][-1]["images"] == ["eA=="]


@pytest.mark.parametrize(("content", "error"), [
    ("", "empty message"), ("not json", "Failed to parse"), ('{"verified": true}', "misses required fields"),
])
def test_malformed_model_answer(http_stub, content, error):
    _, _, response = http_stub
    response.json.return_value = {"message": {"content": content}}
    with pytest.raises(RuntimeError, match=error):
        asyncio.run(OllamaContentScanner().scan({}, []))


def test_model_timeout_propagates(http_stub):
    _, _, response = http_stub
    response.json.side_effect = TimeoutError("simulated timeout")
    with pytest.raises(TimeoutError, match="simulated timeout"):
        asyncio.run(OllamaContentScanner().scan({}, []))


@pytest.mark.parametrize(("container", "host"), [(False, "localhost"), (True, "backend")])
def test_issue_api_contract(monkeypatch, http_stub, container, host):
    monkeypatch.setenv("BETTER_AUTH_SECRET", "fake-service-key")
    monkeypatch.delenv("IN_CONTAINER", raising=False)
    if container:
        monkeypatch.setenv("IN_CONTAINER", "1")
    _, client, response = http_stub
    response.json.return_value = {"issueId": 7}
    api = IssueBackendApi()
    assert asyncio.run(api.get_issue(7)) == {"issueId": 7}
    asyncio.run(api.put_llm_answer(7, False))
    assert client.get.call_args.args == (f"http://{host}:3000/reports/7",)
    assert client.get.call_args.kwargs["headers"] == {"x-service-key": "fake-service-key"}
    assert client.put.call_args.args == (f"http://{host}:3000/reports/7/llm_answer",)
    assert client.put.call_args.kwargs["json"] == {"matureContent": False}
    assert response.raise_for_status.call_count == 2


@pytest.mark.parametrize(("container", "host"), [(False, "localhost"), (True, "minio")])
def test_loads_object_bytes(monkeypatch, container, host):
    monkeypatch.setenv("MINIO_MAIN_BUCKET", "photos")
    monkeypatch.delenv("IN_CONTAINER", raising=False)
    if container:
        monkeypatch.setenv("IN_CONTAINER", "1")
    client = MagicMock()
    client.get_object.return_value.read.return_value = b"picture"
    constructor = MagicMock(return_value=client)
    monkeypatch.setattr("minio.Minio", constructor)
    assert load_issue_files({"links": ["photos/report/1.png"]}) == [b"picture"]
    assert constructor.call_args.args == (f"{host}:9000",)
    client.get_object.assert_called_once_with(bucket_name="photos", object_name="report/1.png")


@pytest.mark.parametrize("stage", ["success", "read", "files", "scan", "write"])
def test_worker_pipeline(monkeypatch, stage):
    api = SimpleNamespace(get_issue=AsyncMock(return_value={"issueId": 7}), put_llm_answer=AsyncMock())
    scanner = SimpleNamespace(scan=AsyncMock(return_value={"verified": True, "message": ""}))
    loader = MagicMock(return_value=[b"image"])
    monkeypatch.setattr("code.handle_issue_created.build_scanner", lambda: scanner)
    monkeypatch.setattr("code.handle_issue_created.IssueBackendApi", lambda: api)
    if stage == "success":
        asyncio.run(handle_issue_created({"issueId": 7}, load_files=loader))
        api.put_llm_answer.assert_awaited_once_with(7, False)
    else:
        failure = {"read": api.get_issue, "files": loader, "scan": scanner.scan, "write": api.put_llm_answer}[stage]
        failure.side_effect = RuntimeError(stage)
        with pytest.raises(RuntimeError, match=stage):
            asyncio.run(handle_issue_created({"issueId": 7}, load_files=loader))
        if stage != "write":
            api.put_llm_answer.assert_not_awaited()


@pytest.mark.parametrize(("retry_count", "result"), [(None, "ack"), (0, "retry"), (2, "retry"), (3, "reject"), (1, "invalid")])
def test_NF_Rel_1_broker_handler(monkeypatch, retry_count, result):
    monkeypatch.delenv("IN_CONTAINER", raising=False)
    broker = RabbitMQClient()
    channel = SimpleNamespace(is_closed=False, get_queue=AsyncMock())
    callback = AsyncMock(side_effect=RuntimeError("simulated failure") if result in {"retry", "reject"} else None)
    message = SimpleNamespace(
        body=b"invalid" if result == "invalid" else b'{"issueId":7}',
        headers=None if retry_count is None else {"x-retry-count": retry_count},
        ack=AsyncMock(), reject=AsyncMock(),
        channel=SimpleNamespace(basic_publish=AsyncMock()),
    )
    broker.connection = SimpleNamespace(channel=AsyncMock(return_value=channel), close=AsyncMock())
    queue = SimpleNamespace(consume=AsyncMock())
    channel.get_queue.return_value = queue

    async def consume(handler):
        await handler(message)
        broker.is_consuming = False

    queue.consume.side_effect = consume

    async def scenario():
        await broker.consume_issues(callback)
        await broker.close()

    asyncio.run(scenario())
    channel.get_queue.assert_awaited_once_with("issue.created.queue")
    if result in {"retry", "invalid"}:
        payload = message.channel.basic_publish.call_args.kwargs
        assert payload["routing_key"] == "issue.created.retry"
        assert payload["properties"].headers == {"x-retry-count": retry_count + 1}
        message.ack.assert_awaited_once()
        message.reject.assert_not_awaited()
    elif result == "reject":
        message.reject.assert_awaited_once_with(requeue=False)
        message.ack.assert_not_awaited()
    else:
        callback.assert_awaited_once_with({"issueId": 7}, message)
        message.ack.assert_awaited_once()
        message.channel.basic_publish.assert_not_awaited()
    broker.connection.close.assert_awaited_once()


@pytest.mark.parametrize("broken", [False, True])
def test_broker_connect(monkeypatch, broken):
    monkeypatch.setenv("IN_CONTAINER", "1")
    monkeypatch.setenv("RABBITMQ_USER", "unit")
    monkeypatch.setenv("RABBITMQ_PASSWORD", "test")
    broker = RabbitMQClient()
    channel = object()
    connection = SimpleNamespace(channel=AsyncMock(return_value=channel))
    connect = AsyncMock(return_value=connection, side_effect=OSError("cannot connect") if broken else None)
    monkeypatch.setattr("aio_pika.connect_robust", connect)
    if broken:
        with pytest.raises(OSError, match="cannot connect"):
            asyncio.run(broker.connect())
    else:
        asyncio.run(broker.connect())
        assert broker.channel is channel
    connect.assert_awaited_once_with("amqp://unit:test@rabbitmq:5672", reconnect_interval=5)


def test_cli_scans_file(monkeypatch, tmp_path):
    image = tmp_path / "image.png"
    image.write_bytes(b"fixture")
    assert scan_images_ollama.read_image_bytes(str(image)) == b"fixture"
    scanner = AsyncMock(return_value={"verified": True, "message": ""})
    monkeypatch.setattr(OllamaContentScanner, "scan", scanner)
    assert asyncio.run(scan_images_ollama.moderate_image({"issueId": 7}, [b"fixture"]))["verified"] is True


@pytest.mark.parametrize("broken", [False, True])
def test_cli_reports_scan_status(monkeypatch, broken):
    monkeypatch.setattr(scan_images_ollama, "read_image_bytes", lambda path: b"fixture")
    scan = AsyncMock(return_value={"verified": True}, side_effect=OSError("fixture failure") if broken else None)
    monkeypatch.setattr(scan_images_ollama, "moderate_image", scan)
    assert asyncio.run(scan_images_ollama.main()) == (1 if broken else 0)


def test_declared_interfaces_and_model_default(monkeypatch):
    monkeypatch.delenv("OLLAMA_MODEL", raising=False)
    assert ollama_model() == "llava:7b"
    with pytest.raises(NotImplementedError):
        asyncio.run(ContentScanner().scan({}, []))
    with pytest.raises(NotImplementedError):
        asyncio.run(IssueApi().get_issue(7))
    with pytest.raises(NotImplementedError):
        asyncio.run(IssueApi().put_llm_answer(7, True))


def test_waits_for_queue_without_blocking_the_test(monkeypatch):
    broker = RabbitMQClient()
    queue = SimpleNamespace(consume=AsyncMock())
    channel = SimpleNamespace(is_closed=False, get_queue=AsyncMock(side_effect=[OSError("not ready"), queue]))
    broker.connection = SimpleNamespace(channel=AsyncMock(return_value=channel))
    broker.channel = SimpleNamespace(is_closed=True)
    waits = []

    async def sleep(seconds):
        waits.append(seconds)
        if seconds == 1:
            broker.is_consuming = False

    monkeypatch.setattr(worker_main.asyncio, "sleep", sleep)
    asyncio.run(broker.consume_issues(AsyncMock()))
    assert waits == [5, 1]
    assert channel.get_queue.await_count == 2
    queue.consume.assert_awaited_once()


def test_close_without_a_connection_resets_consumption():
    broker = RabbitMQClient()
    broker.is_consuming = True
    asyncio.run(broker.close())
    assert broker.is_consuming is False
    assert broker.connection is None


@pytest.mark.parametrize("interrupt", [False, True])
def test_entry_lifecycle_closes_the_client(monkeypatch, interrupt):
    delay = AsyncMock()
    connect = AsyncMock(side_effect=KeyboardInterrupt if interrupt else None)
    consumer = AsyncMock()
    close = AsyncMock()
    wait = AsyncMock()
    client = SimpleNamespace(connect=connect, consume_issues=consumer, close=close)
    monkeypatch.setenv("RABBITMQ_DELAY_SECONDS", "3")
    monkeypatch.setattr(worker_main, "RabbitMQClient", lambda: client)
    monkeypatch.setattr(worker_main.asyncio, "sleep", delay)

    async def exercise():
        with monkeypatch.context() as context:
            context.setattr(worker_main.asyncio, "Event", lambda: SimpleNamespace(wait=wait))
            await worker_main.main()

    asyncio.run(exercise())
    delay.assert_awaited_once_with(3)
    close.assert_awaited_once()
    if interrupt:
        consumer.assert_not_called()
        wait.assert_not_awaited()
    else:
        consumer.assert_called_once_with(handle_issue_created)
        wait.assert_awaited_once()
