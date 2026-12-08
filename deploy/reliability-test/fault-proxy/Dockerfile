FROM python:3.13-alpine
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
COPY proxy.py faultctl.py healthcheck.py ./
RUN addgroup -S proxy && adduser -S proxy -G proxy
USER proxy
EXPOSE 8081 8082 8083 8084 8090
HEALTHCHECK --interval=5s --timeout=3s --retries=12 CMD ["python", "/app/healthcheck.py"]
ENTRYPOINT ["python", "/app/proxy.py"]
