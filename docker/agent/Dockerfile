FROM python:3.12-slim
LABEL org.opencontainers.image.title="Wargame trusted agent supervisor"
LABEL io.wargame.agent-runtime="v1"
ENV PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1
RUN mkdir -p /opt/wargame /submission /rules /scratch && chmod 755 /opt/wargame /submission /rules
RUN touch /rules/rules.md /rules/manifest.json /rules/chunks.jsonl
COPY supervisor.py /opt/wargame/supervisor.py
RUN chmod 444 /opt/wargame/supervisor.py
WORKDIR /scratch
CMD ["python", "-I", "/opt/wargame/supervisor.py"]
