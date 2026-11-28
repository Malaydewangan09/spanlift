package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// telegramClient calls the Bot API. The token is part of the base URL, so errors never include the URL.
type telegramClient struct {
	base string
	http *http.Client
}

func (t *telegramClient) call(ctx context.Context, method string, in, out any) error {
	b, err := json.Marshal(in)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, t.base+method, bytes.NewReader(b))
	if err != nil {
		return errors.New("build telegram request")
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := t.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return fmt.Errorf("telegram %s: request failed", method)
	}
	defer resp.Body.Close()
	var body struct {
		OK          bool            `json:"ok"`
		Description string          `json:"description"`
		Result      json.RawMessage `json:"result"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return fmt.Errorf("telegram %s: status %d", method, resp.StatusCode)
	}
	if !body.OK {
		return fmt.Errorf("telegram %s: %s", method, body.Description)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(body.Result, out)
}

type tgChat struct {
	ID   int64  `json:"id"`
	Type string `json:"type"`
}

type tgMessage struct {
	MessageID int64  `json:"message_id"`
	Chat      tgChat `json:"chat"`
	Text      string `json:"text"`
}

type tgUpdate struct {
	UpdateID int64      `json:"update_id"`
	Message  *tgMessage `json:"message"`
	Callback *struct {
		ID   string `json:"id"`
		From struct {
			FirstName string `json:"first_name"`
		} `json:"from"`
		Message *tgMessage `json:"message"`
		Data    string     `json:"data"`
	} `json:"callback_query"`
}

// Telegram sends the morning brief and takes the morning decision from one linked chat.
// Only that chat's buttons act, through the same path as the workspace.
type Telegram struct {
	client    *telegramClient
	api       *API
	publicURL string
	path      string
	linkCode  string

	mu     sync.Mutex
	chatID int64
	sent   map[int64]string // message id -> the HTML text sent, so an edit keeps the formatting
}

func NewTelegram(token, apiBase, publicURL, path string, chatID int64, api *API) (*Telegram, error) {
	t := &Telegram{
		client:    &telegramClient{base: strings.TrimRight(apiBase, "/") + "/bot" + token + "/", http: &http.Client{Timeout: 45 * time.Second}},
		api:       api,
		publicURL: publicURL,
		path:      path,
		chatID:    chatID,
		sent:      map[int64]string{},
	}
	if t.chatID == 0 {
		if b, err := os.ReadFile(path); err == nil {
			var stored struct {
				ChatID int64 `json:"chat_id"`
			}
			if err := json.Unmarshal(b, &stored); err != nil {
				return nil, fmt.Errorf("telegram link file %s is not valid JSON, fix or move it: %w", path, err)
			}
			t.chatID = stored.ChatID
		}
	}
	if t.chatID == 0 {
		n, err := rand.Int(rand.Reader, big.NewInt(900000))
		if err != nil {
			return nil, err
		}
		t.linkCode = strconv.FormatInt(100000+n.Int64(), 10)
		slog.Info("to link Telegram, send this to the bot in a private chat", "command", "/link "+t.linkCode)
	}
	return t, nil
}

func (t *Telegram) linkedChat() int64 {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.chatID
}

// Notify sends the brief for a pause and returns the detail for the decision log. It never fails the pause.
func (t *Telegram) Notify(ctx context.Context, e Experiment, at time.Time, a Assessment, usersMoved int) string {
	chat := t.linkedChat()
	if chat == 0 {
		return "telegram failed: no chat linked"
	}
	link := workspaceLink(t.publicURL, e.ID)
	text := morningBrief(e, at, a, usersMoved, link)
	id := strconv.Itoa(e.ID)
	approve := "Approve rollout"
	if a.Verdict.Winner != nil && *a.Verdict.Winner == controlArm {
		approve = "Approve anyway"
	}
	rows := [][]map[string]string{
		{{"text": approve, "callback_data": "approve:" + id}, {"text": "Keep paused", "callback_data": "keep:" + id}},
	}
	// Telegram rejects buttons that point at localhost, and one bad button fails the whole message.
	if isPublic(link) {
		rows = append(rows, []map[string]string{{"text": "Open workspace", "url": link}})
	}
	keyboard := map[string]any{"inline_keyboard": rows}
	var msg tgMessage
	err := t.client.call(ctx, "sendMessage", map[string]any{
		"chat_id": chat, "text": text, "parse_mode": "HTML", "reply_markup": keyboard, "disable_web_page_preview": true,
	}, &msg)
	if err != nil {
		t.unlinkIfGone(err)
		return "telegram failed: " + err.Error()
	}
	t.mu.Lock()
	t.sent[msg.MessageID] = text
	t.mu.Unlock()
	return briefSent
}

const briefSent = "morning brief sent to Telegram"

// Run long-polls for updates until ctx ends, backing off on errors.
func (t *Telegram) Run(ctx context.Context) {
	var offset int64
	backoff := time.Second
	for ctx.Err() == nil {
		var updates []tgUpdate
		err := t.client.call(ctx, "getUpdates", map[string]any{
			"offset": offset, "timeout": 30, "allowed_updates": []string{"message", "callback_query"},
		}, &updates)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			slog.Warn("telegram poll failed", "error", err, "retry_in", backoff)
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			backoff = min(backoff*2, 30*time.Second)
			continue
		}
		backoff = time.Second
		for _, u := range updates {
			offset = u.UpdateID + 1
			t.handle(ctx, u)
		}
	}
}

func (t *Telegram) handle(ctx context.Context, u tgUpdate) {
	switch {
	case u.Callback != nil:
		t.handleCallback(ctx, u)
	case u.Message != nil:
		t.handleMessage(ctx, u.Message)
	}
}

func (t *Telegram) handleMessage(ctx context.Context, m *tgMessage) {
	if m.Chat.Type != "private" {
		return
	}
	t.mu.Lock()
	linked, code := t.chatID, t.linkCode
	t.mu.Unlock()
	if linked != 0 {
		return
	}
	if code == "" || strings.TrimSpace(m.Text) != "/link "+code {
		t.reply(ctx, m.Chat.ID, "Send /link followed by the code in the Spanlift controller log.")
		return
	}
	if err := t.saveChat(m.Chat.ID); err != nil {
		slog.Error("save telegram link", "error", err)
		t.reply(ctx, m.Chat.ID, "Linking failed on the controller. Check its log.")
		return
	}
	slog.Info("telegram chat linked")
	t.reply(ctx, m.Chat.ID, "Linked. Spanlift will message you here when it pauses an experiment.")
}

func (t *Telegram) saveChat(chatID int64) error {
	b, err := json.Marshal(map[string]int64{"chat_id": chatID})
	if err != nil {
		return err
	}
	if err := os.WriteFile(t.path, b, 0o600); err != nil {
		return err
	}
	t.mu.Lock()
	t.chatID, t.linkCode = chatID, ""
	t.mu.Unlock()
	return nil
}

// unlinkIfGone drops a chat the bot can no longer reach (a new token, or the user blocked the bot) and
// logs a fresh link code, so linking again needs no restart.
func (t *Telegram) unlinkIfGone(err error) {
	msg := err.Error()
	if !strings.Contains(msg, "chat not found") && !strings.Contains(msg, "Forbidden") {
		return
	}
	n, rerr := rand.Int(rand.Reader, big.NewInt(900000))
	if rerr != nil {
		return
	}
	t.mu.Lock()
	t.chatID, t.linkCode = 0, strconv.FormatInt(100000+n.Int64(), 10)
	code := t.linkCode
	t.mu.Unlock()
	_ = os.Remove(t.path)
	slog.Warn("telegram chat unreachable, link again by sending this to the bot", "command", "/link "+code)
}

func (t *Telegram) handleCallback(ctx context.Context, u tgUpdate) {
	cb := u.Callback
	if cb.Message == nil || cb.Message.Chat.ID != t.linkedChat() {
		t.answer(ctx, cb.ID, "Not allowed.")
		return
	}
	verb, idText, _ := strings.Cut(cb.Data, ":")
	id, err := strconv.Atoi(idText)
	if err != nil {
		t.answer(ctx, cb.ID, "Unknown action.")
		return
	}
	var kind DecisionKind
	var ac action
	var done string
	switch verb {
	case "approve":
		kind, ac, done = KindApproved, t.api.approveAction(), "Approved"
	case "keep":
		kind, ac, done = KindKeptPaused, t.api.keepPausedAction(), "Kept paused"
	default:
		t.answer(ctx, cb.ID, "Unknown action.")
		return
	}
	by := cleanSigner(cb.From.FirstName + " via Telegram")
	dec, aerr := t.api.act(ctx, id, kind, by, ac)
	var footer string
	if aerr != nil {
		if aerr.cause != nil {
			slog.Error("telegram decision failed", "error", aerr.cause)
		}
		t.answer(ctx, cb.ID, aerr.msg)
		if aerr.status != http.StatusConflict {
			return
		}
		footer = html.EscapeString(aerr.msg)
	} else {
		t.answer(ctx, cb.ID, done+".")
		footer = fmt.Sprintf("<b>%s by %s at %s.</b>", done, html.EscapeString(dec.By), dec.At.Local().Format("15:04"))
	}
	t.mu.Lock()
	original, ok := t.sent[cb.Message.MessageID]
	t.mu.Unlock()
	if !ok {
		original = html.EscapeString(cb.Message.Text)
	}
	if err := t.client.call(ctx, "editMessageText", map[string]any{
		"chat_id": cb.Message.Chat.ID, "message_id": cb.Message.MessageID, "text": original + "\n\n" + footer,
		"parse_mode": "HTML", "disable_web_page_preview": true,
	}, nil); err != nil {
		slog.Warn("telegram edit failed", "error", err)
	}
}

func (t *Telegram) answer(ctx context.Context, callbackID, text string) {
	if err := t.client.call(ctx, "answerCallbackQuery", map[string]any{"callback_query_id": callbackID, "text": text}, nil); err != nil {
		slog.Warn("telegram answer failed", "error", err)
	}
}

func (t *Telegram) reply(ctx context.Context, chat int64, text string) {
	if err := t.client.call(ctx, "sendMessage", map[string]any{"chat_id": chat, "text": text}, nil); err != nil {
		slog.Warn("telegram reply failed", "error", err)
	}
}

func isPublic(link string) bool {
	u, err := url.Parse(link)
	if err != nil {
		return false
	}
	host := u.Hostname()
	if host == "localhost" {
		return false
	}
	ip := net.ParseIP(host)
	return ip == nil || !(ip.IsLoopback() || ip.IsPrivate() || ip.IsUnspecified())
}

// SendText sends a plain message to the linked chat.
func (t *Telegram) SendText(ctx context.Context, text string) error {
	chat := t.linkedChat()
	if chat == 0 {
		return errors.New("no chat linked")
	}
	return t.client.call(ctx, "sendMessage", map[string]any{"chat_id": chat, "text": text}, nil)
}
