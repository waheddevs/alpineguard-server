FROM python:3.14-slim
WORKDIR /app
COPY cv/requirements.lock /app/cv/requirements.lock
RUN pip install --no-cache-dir -r /app/cv/requirements.lock
COPY cv /app/cv
RUN pip install --no-cache-dir --no-deps /app/cv
ENTRYPOINT ["python", "-m", "alpine_guard"]
