# Kernova Go SDK

HTTP client for the Kernova Gateway API.

**[Documentation](https://docs-app.kernova.site)** · [Gateway API](https://docs-app.kernova.site/guides/gateway-api/) · [GitHub](https://github.com/GodwinAdu/kernova)

## Installation

```bash
go get github.com/GodwinAdu/kernova/sdks/go
```

## Usage

```go
package main

import (
    "fmt"
    "log"

    kernova "github.com/GodwinAdu/kernova/sdks/go"
)

func main() {
    client := kernova.NewClient("http://localhost:3000", "your-api-key")

    // Submit an intent
    result, err := client.Ask("Summarize today's emails", "query", "high")
    if err != nil {
        log.Fatal(err)
    }
    fmt.Println(result.Answer)

    // OpenAI-compatible chat
    reply, err := client.Chat([]kernova.ChatMessage{
        {Role: "user", Content: "Hello!"},
    }, "kernova")
    if err != nil {
        log.Fatal(err)
    }
    fmt.Println(reply)

    // Health check
    health, err := client.Health()
    if err != nil {
        log.Fatal(err)
    }
    fmt.Printf("Running: %v, Agents: %d\n", health.Running, health.Agents)
}
```

## API

### `NewClient(baseURL, apiKey) *Client`

### `(*Client) Ask(goal, intentType, priority) (*IntentResult, error)`

### `(*Client) Chat(messages, model) (string, error)`

### `(*Client) Health() (*HealthStatus, error)`
