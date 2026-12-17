FROM golang:1.24-alpine AS builder

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /app/chat-server ./main.go

FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata wget
WORKDIR /app

COPY --from=builder /app/chat-server /app/chat-server
COPY src/config/config.example.yaml /app/src/config/config.yaml

EXPOSE 8090

ENTRYPOINT ["/app/chat-server"]
