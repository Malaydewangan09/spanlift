FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY web ./web
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /controller . && mkdir /data

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /controller /controller
# Owned by nonroot, so a fresh named volume mounted here is writable for the decision log.
COPY --from=build --chown=nonroot:nonroot /data /data
WORKDIR /data
EXPOSE 8090
ENTRYPOINT ["/controller"]
