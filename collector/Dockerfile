FROM golang:1.26 AS build
WORKDIR /build
RUN go install go.opentelemetry.io/collector/cmd/builder@v0.165.0
COPY exporter ./exporter
COPY collector/builder-config.yaml ./collector/
WORKDIR /build/collector
RUN --mount=type=cache,target=/root/.cache/go-build \
    --mount=type=cache,target=/go/pkg/mod \
    builder --config builder-config.yaml

FROM gcr.io/distroless/static:nonroot
COPY --from=build /build/collector/otelcol-spanlift/otelcol-spanlift /otelcol
COPY collector/config.yaml /etc/otelcol/config.yaml
ENTRYPOINT ["/otelcol"]
CMD ["--config", "/etc/otelcol/config.yaml"]
EXPOSE 4317 4318
