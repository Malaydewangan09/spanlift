package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeBotAPI records Bot API calls and answers sendMessage with message id 77.
type fakeBotAPI struct {
	mu    sync.Mutex
	calls []map[string]any
}

func (f *fakeBotAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	body["method"] = r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
	f.mu.Lock()
	f.calls = append(f.calls, body)
	f.mu.Unlock()
	result := any(true)
	if body["method"] == "sendMessage" {
		result = map[string]any{"message_id": 77, "chat": map[string]any{"id": body["chat_id"]}}
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "result": result})
}

func (f *fakeBotAPI) find(method string) []map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []map[string]any
	for _, c := range f.calls {
		if c["method"] == method {
			out = append(out, c)
		}
	}
	return out
}

const linkedChat = 4242

func newTestTelegram(t *testing.T, fs *fakeFlagsmith, chatID int64) (*Telegram, *fakeBotAPI, *Controller) {
	t.Helper()
	ctl, _ := newTestController(t, fs)
	bot := &fakeBotAPI{}
	srv := httptest.NewServer(bot)
	t.Cleanup(srv.Close)
	tg, err := NewTelegram("TOKEN", srv.URL, "http://localhost:8090", filepath.Join(t.TempDir(), "telegram.json"), chatID, &API{ctl: ctl, envKey: "env"})
	if err != nil {
		t.Fatal(err)
	}
	ctl.notifier = tg
	return tg, bot, ctl
}

func callback(chat int64, data string) tgUpdate {
	var u tgUpdate
	_ = json.Unmarshal([]byte(`{"update_id":1,"callback_query":{"id":"cb","from":{"first_name":"Priya"},"data":"`+data+
		`","message":{"message_id":77,"chat":{"id":`+itoa(chat)+`,"type":"private"},"text":"brief"}}}`), &u)
	return u
}

func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestPauseSendsTheBriefAndApproveFromTheLinkedChatShips(t *testing.T) {
	fs := &fakeFlagsmith{status: statusRunning, risky: true}
	tg, bot, ctl := newTestTelegram(t, fs, linkedChat)

	ctl.checkAll(context.Background())

	sent := bot.find("sendMessage")
	if len(sent) != 1 || !strings.Contains(sent[0]["text"].(string), "990 users are back on the old code") {
		t.Fatalf("sendMessage calls = %v, want one brief", sent)
	}
	if all := ctl.decisions.For(1); all[len(all)-1].Kind != KindNotified || all[len(all)-1].Detail != "morning brief sent to Telegram" {
		t.Fatalf("last decision = %+v, want notified", all[len(all)-1])
	}

	tg.handle(context.Background(), callback(linkedChat, "approve:1"))

	last, _ := ctl.decisions.Last(1)
	if last.Kind != KindApproved || last.By != "Priya via Telegram" {
		t.Fatalf("decision = %+v, want approved by Priya via Telegram", last)
	}
	edits := bot.find("editMessageText")
	if len(edits) != 1 || !strings.Contains(edits[0]["text"].(string), "Approved by Priya via Telegram") {
		t.Fatalf("edits = %v, want the message signed", edits)
	}
}

func TestCallbackFromAnotherChatIsRefused(t *testing.T) {
	fs := &fakeFlagsmith{status: statusRunning, risky: true}
	tg, bot, ctl := newTestTelegram(t, fs, linkedChat)
	ctl.checkAll(context.Background())

	tg.handle(context.Background(), callback(999, "approve:1"))

	if last, _ := ctl.decisions.Last(1); last.Kind != KindPaused {
		t.Fatalf("last decision = %+v, want still paused", last)
	}
	answers := bot.find("answerCallbackQuery")
	if len(answers) != 1 || answers[0]["text"] != "Not allowed." {
		t.Fatalf("answers = %v, want Not allowed", answers)
	}
}

func TestSecondTapAnswersWithTheConflict(t *testing.T) {
	fs := &fakeFlagsmith{status: statusRunning, risky: true}
	tg, bot, ctl := newTestTelegram(t, fs, linkedChat)
	ctl.checkAll(context.Background())
	tg.handle(context.Background(), callback(linkedChat, "keep:1"))

	tg.handle(context.Background(), callback(linkedChat, "keep:1"))

	answers := bot.find("answerCallbackQuery")
	if got := answers[len(answers)-1]["text"]; got != "This experiment is kept paused, so it cannot be kept paused." {
		t.Fatalf("answer = %v, want the conflict message", got)
	}
	if n := len(ctl.decisions.For(1)); n != 4 {
		t.Fatalf("decisions = %d, want watching, paused, notified, kept_paused only", n)
	}
}

func TestOnlyTheLinkCodeLinksAChat(t *testing.T) {
	tg, _, _ := newTestTelegram(t, &fakeFlagsmith{status: statusRunning}, 0)
	msg := func(text string) *tgMessage {
		return &tgMessage{Chat: tgChat{ID: 555, Type: "private"}, Text: text}
	}

	tg.handleMessage(context.Background(), msg("/start"))
	if tg.linkedChat() != 0 {
		t.Fatal("linked without the code")
	}
	tg.handleMessage(context.Background(), msg("/link "+tg.linkCode))
	if tg.linkedChat() != 555 {
		t.Fatalf("linked chat = %d, want 555", tg.linkedChat())
	}
	reopened, err := NewTelegram("TOKEN", "http://unused", "", tg.path, 0, nil)
	if err != nil || reopened.linkedChat() != 555 {
		t.Fatalf("after restart linked chat = %d (%v), want 555 from the file", reopened.linkedChat(), err)
	}
}

func TestLocalWorkspaceLinkIsNotAButton(t *testing.T) {
	fs := &fakeFlagsmith{status: statusRunning, risky: true}
	_, bot, ctl := newTestTelegram(t, fs, linkedChat)
	ctl.checkAll(context.Background())

	rows := bot.find("sendMessage")[0]["reply_markup"].(map[string]any)["inline_keyboard"].([]any)
	if len(rows) != 1 {
		t.Fatalf("keyboard rows = %v, want only the decision buttons for a localhost link", rows)
	}
	if isPublic("http://localhost:8090/#/x") || isPublic("http://192.168.1.4:8090") || !isPublic("https://spanlift.example.com/#/x") {
		t.Fatal("isPublic misclassified a link")
	}
}

type flakyNotifier struct{ calls int }

func (f *flakyNotifier) Notify(context.Context, Experiment, time.Time, Assessment, int) string {
	f.calls++
	if f.calls == 1 {
		return "telegram failed: Bad Request"
	}
	return briefSent
}

func TestFailedBriefIsResentOnTheNextCheck(t *testing.T) {
	fs := &fakeFlagsmith{status: statusRunning, risky: true}
	ctl, _ := newTestController(t, fs)
	n := &flakyNotifier{}
	ctl.notifier = n

	ctl.checkAll(context.Background())
	ctl.checkAll(context.Background())
	ctl.checkAll(context.Background())

	if n.calls != 2 {
		t.Fatalf("notify calls = %d, want the failed brief resent once and then left alone", n.calls)
	}
	if last, _ := ctl.decisions.Last(1); last.Kind != KindPaused {
		t.Fatalf("status decision = %+v, want still paused", last)
	}
}

func TestBriefCarriesFlagsmithsVerdictAndApproveAnyway(t *testing.T) {
	results := errorResults(990, 90, 1010, 45, 0.01)
	results[0].Inference = map[string]Inference{"cache": {ChanceToWin: 0.001}}
	a := assess(guardrail, latencyMetric, links, results)

	if a.Verdict.Winner == nil || *a.Verdict.Winner != controlArm || *a.Verdict.Chance < 0.99 {
		t.Fatalf("verdict = %+v, want control at over 99%%", a.Verdict)
	}
	if got := verdictLine(a.Verdict); got != "Flagsmith's verdict on request_latency_ms: the old code wins (over 99% chance to be best)." {
		t.Fatalf("verdict line = %q", got)
	}

	tg, bot, _ := newTestTelegram(t, &fakeFlagsmith{status: statusPaused}, linkedChat)
	tg.Notify(context.Background(), Experiment{ID: 1, Name: "Cache the price book"}, time.Now(), a, 990)
	row := bot.find("sendMessage")[0]["reply_markup"].(map[string]any)["inline_keyboard"].([]any)[0].([]any)
	if label := row[0].(map[string]any)["text"]; label != "Approve anyway" {
		t.Fatalf("approve label = %v, want Approve anyway when the old code wins", label)
	}
}

func TestTelegramTestMessageNeedsALinkedChat(t *testing.T) {
	tg, bot, ctl := newTestTelegram(t, &fakeFlagsmith{status: statusRunning}, 0)
	mux := http.NewServeMux()
	api := &API{ctl: ctl, envKey: "env", telegram: tg}
	api.routes(mux)

	if rec := post(t, mux, "/api/telegram/test", `{}`); rec.Code != http.StatusConflict {
		t.Fatalf("unlinked status %d, want 409", rec.Code)
	}
	if err := tg.saveChat(linkedChat); err != nil {
		t.Fatal(err)
	}
	if rec := post(t, mux, "/api/telegram/test", `{}`); rec.Code != http.StatusOK {
		t.Fatalf("linked status %d %s, want 200", rec.Code, rec.Body)
	}
	sent := bot.find("sendMessage")
	if len(sent) != 1 || sent[0]["text"] != testMessage || len(ctl.decisions.For(1)) != 0 {
		t.Fatalf("sent = %v, decisions = %v, want one test message and no decision row", sent, ctl.decisions.For(1))
	}
}
