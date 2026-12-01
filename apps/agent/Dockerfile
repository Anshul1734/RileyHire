# Voice agent worker. Build from the repo root:
#   docker build -f apps/agent/Dockerfile -t vic-agent .
FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 HF_HOME=/home/agent/.cache/huggingface
RUN useradd --create-home --uid 10001 agent
WORKDIR /app
COPY apps/agent/pyproject.toml ./
COPY apps/agent/src ./src
RUN pip install .
USER agent
# Bake VAD and turn-detector weights into the image so jobs start without downloads.
RUN python -m interviewer.main download-files
ENV EVENT_SPILL_DIR=/home/agent/spill
CMD ["python", "-m", "interviewer.main", "start"]
