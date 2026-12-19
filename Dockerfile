FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    OLM_HOST=0.0.0.0 \
    OLM_TRUST_PROXY=1 \
    OLM_DB=/data/olm.db

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py api.py db.py security.py serve.py sse.py ./
COPY templates ./templates
COPY static ./static

RUN mkdir -p /data

EXPOSE 7860

# Render injects PORT; Waitress binds $PORT. Free instances have an
# ephemeral filesystem, so /data/olm.db resets on redeploy/restart.
CMD ["sh", "-c", "OLM_PORT=${PORT:-7860} exec python serve.py"]
