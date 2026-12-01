from interviewer.turn_tracker import TurnTracker


def make() -> TurnTracker:
    return TurnTracker(session_id="s", next_index=0, session_epoch_s=100.0)


def test_opening_line_has_no_stage_timings():
    t = make()
    ev = t.on_assistant_message("Hi, welcome!", {"e2e_latency": 0.5, "started_speaking_at": 101.0}, False, 101.0)
    assert ev is not None
    assert ev.index == 0
    assert ev.metrics is None  # nothing to measure from: the user has not spoken yet
    assert ev.started_at_ms == 1000


def test_reply_maps_livekit_metrics_to_stage_timings():
    t = make()
    t.on_assistant_message("Hi", {}, False, 100.5)
    user = t.on_user_message(
        "  I led the migration.  ",
        {"transcription_delay": 0.2, "started_speaking_at": 102.0, "stopped_speaking_at": 106.0},
        106.1,
    )
    assert user.index == 1 and user.text == "I led the migration."
    assert (user.started_at_ms, user.ended_at_ms) == (2000, 6000)

    t.add_retrieval(60)
    t.add_retrieval(40)
    t.add_llm_usage(1000, 25)
    t.add_tts_characters(42)
    reply = t.on_assistant_message(
        "What was hardest?",
        {"llm_node_ttft": 0.3, "tts_node_ttfb": 0.15, "e2e_latency": 0.71, "started_speaking_at": 106.8},
        True,
        106.7,
    )
    m = reply.metrics
    assert (m.stt_ms, m.retrieval_ms, m.llm_first_token_ms, m.tts_first_audio_ms, m.end_to_end_ms) == (
        200,
        100,
        300,
        150,
        710,
    )
    assert m.barge_in is True
    assert reply.usage.llm_input_tokens == 1000 and reply.usage.tts_characters == 42


def test_accumulators_reset_after_each_reply():
    t = make()
    t.on_user_message("hello", {"transcription_delay": 0.1}, 101)
    t.add_retrieval(50)
    t.set_question("bh-002")
    first = t.on_assistant_message("Q1", {"e2e_latency": 0.6}, False, 102)
    assert first.question_id == "bh-002" and first.metrics.retrieval_ms == 50
    t.on_user_message("answer", {"transcription_delay": 0.1}, 103)
    second = t.on_assistant_message("Q2", {"e2e_latency": 0.6}, False, 104)
    assert second.question_id is None
    assert second.metrics.retrieval_ms is None  # no retrieval ran for this reply
    assert second.usage is None


def test_speech_to_speech_uses_realtime_ttft_and_zero_tts():
    t = TurnTracker(session_id="s", next_index=5, session_epoch_s=0, pipeline="SPEECH_TO_SPEECH")
    t.on_user_message("hi", {}, 1)
    t.set_realtime_ttft(0.42)
    reply = t.on_assistant_message("Hello", {"e2e_latency": 0.5}, False, 2)
    assert reply.index == 6
    assert reply.metrics.llm_first_token_ms == 420
    assert reply.metrics.tts_first_audio_ms == 0
    assert reply.metrics.stt_ms == 0


def test_empty_messages_do_not_consume_an_index():
    t = make()
    assert t.on_user_message("   ", {}, 101) is None
    assert t.on_assistant_message("", {}, False, 101) is None
    assert t.pending_index == 0


def test_resumed_tracker_continues_numbering():
    t = TurnTracker(session_id="s", next_index=12, session_epoch_s=0)
    assert t.on_user_message("back again", {}, 5).index == 12
    assert t.pending_index == 13
