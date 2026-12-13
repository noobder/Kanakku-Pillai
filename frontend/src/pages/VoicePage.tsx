import { Check, CircleCheck, History, LoaderCircle, SendHorizontal, X } from "lucide-react";
import { useDrag } from "../lib/drag";
import BillCard from "../components/BillCard";
import StockGlance from "../components/StockGlance";
import { aboutBill, billText, planBill, type BillLine } from "../lib/bill";
import DataScreen, { mentioned } from "../components/DataScreen";
import Bot from "../components/Bot";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Card, ErrorNote, Loading, ParserBadge, SectionTitle, WhatsAppLink } from "../components/ui";
import { api, downloadFile, type Activity, type ChatLine, type ParserName, type Turn, type View } from "../lib/api";
import { planFor, yesNo, type Outcome, type Plan } from "../lib/commands";
import { inr, num, when } from "../lib/format";
import { geminiKey, onGeminiKeyChange } from "../lib/gemini";
import { languageInfo, useI18n } from "../lib/i18n";
import { liveSupported, startConversation, type Conversation, type LiveState, type ToolResult } from "../lib/live";
import { setGeminiProblem } from "../lib/geminiStatus";
import { useData } from "../lib/useData";
import { EMPLOYEE_PAGES, useIsAdmin } from "../lib/role";
import type { Intent } from "../lib/api";
import type { TabId } from "../App";
import { beep, isStopWord, listenForWake, wakeSupported } from "../lib/wake";
import { screenFor } from "../lib/screens";
import { listenForKanakku } from "../lib/wakeword";
import { localName, withBotName } from "../lib/names";
import PhoneCheck, { phoneReady, sendCode, useOtpRequired, verifyCode } from "../components/PhoneCheck";
import { isChecked, numberKey } from "../lib/otp";

type Pending = Extract<Plan, { kind: "confirm" }> & { parser: ParserName; liveId?: string };

const HANDS_FREE_IDLE_MS = 20_000;
const HANDS_FREE_KEY = "kp-hands-free";
const SCREEN_NAMES: Record<string, string> = {
  home: "Home", dashboard: "Dashboard", bolo: "Home", udhaar: "Credit", stock: "Products", order: "Orders",
  hisaab: "Accounts", notes: "Notes", shabd: "Settings", board: "Planning board",
};
type Reply = Outcome & { parser?: ParserName; choices?: { label: string; intent: Intent }[] };

interface Props {
  version: number;
  onChanged: () => void;
  onOpen: (page: TabId) => void;
  talkRequest: number; // goes up when a microphone button elsewhere is pressed
  visible: boolean; // this screen is the one being shown
  onWake: () => void;
  onShow: (view: View) => void; // put what was asked for on the big screen (the planning board)
}

const validPhone = (value: string) => value.replace(/\D/g, "").length >= 10;

const modeIn = (text: string): "cash" | "upi" | undefined =>
  /\b(upi|gpay|google pay|phonepe|paytm)\b|यूपीआई|யுபிஐ/i.test(text) ? "upi" : /\b(cash|nakad|naqad|rokkam)\b|नकद|கேஷ்|ரொக்கம்/i.test(text) ? "cash" : undefined;

export default function VoicePage({ version, onChanged, onOpen, talkRequest, visible, onWake, onShow }: Props) {
  const shownThisTurn = useRef(false); // something was put on the screen: do not move to another page after it
  const [phone, setPhone] = useState("");
  const [personName, setPersonName] = useState(""); // a new person's name, correctable on the card
  const nameRef = useRef("");
  nameRef.current = personName;
  // What is on the screen: the steps taken for the latest request, and whose records it concerns.
  const [trail, setTrail] = useState<string[]>([]);
  const [focus, setFocus] = useState<{ customer?: number; items: number[] }>({ items: [] });
  const [showLog, setShowLog] = useState(false);
  const [closing, setClosing] = useState(false); // the transcript is sliding away
  function closeLog() {
    setClosing(true);
    window.setTimeout(() => {
      setShowLog(false);
      setClosing(false);
    }, 230);
  }
  const note = (step: string) => setTrail((steps) => (steps.at(-1) === step ? steps : [...steps, step].slice(-5)));
  function freshRequest() {
    setTrail([]);
    setFocus({ items: [] });
  }
  const phoneRef = useRef("");
  phoneRef.current = phone;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const { lang, t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState<Pending>();
  const [reply, setReply] = useState<Reply>();
  const [unknown, setUnknown] = useState<ParserName>();
  const [llmError, setLlmError] = useState<string>();
  const [aiReply, setAiReply] = useState<string>();
  const history = useRef<Turn[]>([]);
  const drag = useDrag();
  const [bill, setBill] = useState<BillLine[]>([]);
  const billRef = useRef<BillLine[]>([]);
  const awaitingAccount = useRef(false);
  function keepBill(next: BillLine[]) {
    billRef.current = next;
    setBill(next);
  }
  const isAdmin = useIsAdmin();
  const otpOn = useRef(true);
  otpOn.current = useOtpRequired();

  /** planFor, plus what this person is allowed to do, and moving to another screen. */
  async function planned(heard: Intent): Promise<Plan> {
    const intent = aboutBill(heard, billRef.current.length > 0, awaitingAccount.current);
    const refused = !isAdmin && (intent.type === "set_price" || intent.type === "set_stock" || intent.type === "daily_summary" || intent.type === "place_order" || intent.type === "give_discount" || intent.type === "pin" || intent.type === "show" || intent.type === "add_supplier" || intent.type === "supplier_bill" || intent.type === "pay_supplier" || intent.type === "edit_customer" || (intent.type === "open_page" && !EMPLOYEE_PAGES.includes(intent.page ?? "")));
    if (refused) return { kind: "answer", text: t.notes.ownerOnly, speech: t.notes.ownerOnly };
    const ids = [intent.item_id, ...(intent.items ?? []).map((line) => line.item_id)].filter((id): id is number => Boolean(id));
    setFocus({ customer: intent.customer_id ?? undefined, items: ids });
    if (intent.customer) note(`${t.stage.customerBook}: ${intent.customer}`);
    if (ids.length) note(t.stage.productList);
    let plan: Plan;
    if (intent.type === "bill" && !intent.candidates?.length) {
      const result = await planBill(intent, billRef.current, t);
      keepBill(result.bill);
      awaitingAccount.current = intent.bill_op === "account" || intent.bill_op === "done";
      plan = result.plan;
    } else plan = await planFor(intent, t);
    if (plan.kind === "confirm") {
      setPhone(plan.phone ?? "");
      setPersonName(plan.editName ?? "");
      note(t.stage.waiting);
      onWake(); // the card must be seen, whichever page is open
    } else if (plan.kind === "answer") note(t.stage.answered);
    // A moment to see and hear the reply before the screen changes.
    if (plan.kind === "answer" && plan.show) {
      const view = plan.show;
      window.setTimeout(() => mounted.current && onShow(view), 300);
    } else if (plan.kind === "answer" && plan.page && plan.page !== "bolo") window.setTimeout(() => mounted.current && onOpen(plan.page as TabId), 900);
    return plan;
  }

  // Speech-to-speech needs a Gemini key; without one, or if it fails, the browser mic is used.
  const key = useSyncExternalStore(onGeminiKeyChange, geminiKey);
  const { data: health } = useData(api.health, []);
  const canTalkLive = liveSupported() && Boolean(key || health?.gemini_server_key);
  const [liveState, setLiveState] = useState<LiveState>("ended");
  const newTurn = useRef(true);
  const conversation = useRef<Conversation | null>(null);

  // The transcript: saved on this computer, line by line.
  const [log, setLog] = useState<ChatLine[]>([]);
  const [partial, setPartial] = useState({ you: "", ai: "" }); // the turn still being spoken
  const partialRef = useRef(partial);
  const [past, setPast] = useState(""); // "day|user" of an earlier conversation being read
  const days = useData(api.chatDays, [version, log.length]);
  const older = useData(() => (past ? api.chat(past.split("|")[0], Number(past.split("|")[1])) : Promise.resolve(undefined)), [past]);
  const chatBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void api.chat().then((lines) => setLog((now) => [...lines, ...now]), () => {});
  }, []);
  function say(who: ChatLine["who"], text: string) {
    if (!text.trim()) return;
    setLog((lines) => [...lines, { who, text: text.trim() }]);
    void api.addChat({ who, text: text.trim().slice(0, 4000) }).catch(() => {});
  }
  function hearing(next: { you: string; ai: string }) {
    partialRef.current = next;
    setPartial(next);
  }
  function endTurn() {
    const { you, ai } = partialRef.current;
    hearing({ you: "", ai: "" });
    say("you", you);
    say("ai", ai);
  }
  const [error, setError] = useState<string>();
  const [mode, setMode] = useState<"cash" | "upi">("cash");

  // Speech callbacks outlive the render that created them, so they read refs.
  const pendingRef = useRef<Pending | undefined>(undefined);
  const busyRef = useRef(false);
  const modeRef = useRef(mode);
  const mounted = useRef(true);
  modeRef.current = mode;

  // Remembered on this computer. It starts listening only after the owner has clicked or typed once on the page,
  // because the browser will not play Gemini's voice before that.
  const [handsFree, setHandsFree] = useState(() => localStorage.getItem(HANDS_FREE_KEY) !== "off");
  const [activated, setActivated] = useState(() => Boolean((navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive));
  useEffect(() => {
    if (activated) return;
    const now = () => setActivated(true);
    window.addEventListener("pointerdown", now, { once: true });
    window.addEventListener("keydown", now, { once: true });
    return () => {
      window.removeEventListener("pointerdown", now);
      window.removeEventListener("keydown", now);
    };
  }, [activated]);
  function chooseHandsFree(on: boolean) {
    localStorage.setItem(HANDS_FREE_KEY, on ? "on" : "off");
    setHandsFree(on);
  }
  const wake = useRef<{ stop: () => void } | null>(null);
  const toggle = useRef(() => {});
  const heardTurn = useRef("");
  const [wakeHeard, setWakeHeard] = useState("");
  // "Kanakku" taught in the owner's own voice; used instead of the browser's speech service when present.

  const { data: today, error: todayError } = useData(() => (isAdmin ? api.today() : Promise.resolve(undefined)), [version, isAdmin]);
  const { data: people } = useData(api.customers, [version]);
  const { data: products } = useData(api.items, [version]);
  const [sideTab, setSideTab] = useState<"stock" | "today">("stock"); // the card beside the conversation

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      conversation.current?.stop();
    };
  }, []);

  function updatePending(next: Pending | undefined) {
    pendingRef.current = next;
    setPending(next);
  }

  function updateBusy(next: boolean) {
    busyRef.current = next;
    setBusy(next);
  }

  // Commands typed while the last one is still being worked out wait their turn, in order.
  const queued = useRef<string[]>([]);
  useEffect(() => {
    if (!busy && queued.current.length) void handle(queued.current.shift()!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  // "yes, UPI" / "cash": how it was paid, said with the yes
  function pickMode(next: "cash" | "upi") {
    modeRef.current = next;
    setMode(next);
  }

  async function confirm(fromGemini = false): Promise<ToolResult> {
    const plan = pendingRef.current;
    if (!plan || busyRef.current) return { status: "failed", message: t.nothingToConfirm };
    if (plan.tapOnly && fromGemini) return { status: "failed", message: t.bill.tapOnly };
    if (plan.editName !== undefined && !nameRef.current.trim()) {
      setError(t.dup.nameAsk);
      return { status: "failed", message: t.dup.nameAsk };
    }
    if (plan.needPhone && !validPhone(phoneRef.current)) {
      setError(t.dup.sayNumber);
      return { status: "failed", message: t.dup.sayNumber };
    }
    if (plan.checkPhone && otpOn.current && !isChecked(phoneRef.current)) {
      setError(t.otp.first);
      return { status: "failed", message: `${t.otp.first} (Ask the owner to send the code, then to say the code the customer got, and call correct_card with it.)` };
    }
    setError(undefined);
    updatePending(undefined);
    updateBusy(true);
    note(t.stage.saving);
    try {
      const outcome = await plan.run(modeRef.current, phoneRef.current || undefined, plan.editName !== undefined ? nameRef.current.trim() : undefined);
      history.current = []; // finished: the next command starts fresh
      if (plan.clearsBill) keepBill([]);
      note(t.stage.saved);
      onChanged();
      if (!mounted.current) return { status: "saved", message: outcome.speech };
      setReply({ ...outcome, parser: plan.parser });
      // May be blocked after a spoken "haan"; the "Open in Messages" button is always shown too.
      if (outcome.orders?.length === 1) window.open(outcome.orders[0].whatsapp_url, "_blank", "noopener");
      if (outcome.link) window.open(outcome.link, "_blank", "noopener");
      say("ai", outcome.text);
      if (!fromGemini) conversation.current?.decided(`The owner tapped Confirm. ${outcome.speech}`);
      return { status: "saved", message: outcome.speech };
    } catch (reason) {
      const message = (reason as Error).message;
      setError(message);
      if (!fromGemini) conversation.current?.decided(`Saving failed: ${message}`);
      return { status: "failed", message };
    } finally {
      updateBusy(false);
    }
  }

  function cancel() {
    if (!pendingRef.current) return;
    history.current = [];
    updatePending(undefined);
    note(t.stage.cancelled);
    setReply({ text: t.cancelled, speech: t.cancelled });
    say("ai", t.cancelled);
    conversation.current?.decided("The owner tapped Cancel. Nothing was saved.");
  }

  /** "Show me the notes": move to that screen, unless a bill or a confirm card needs Home. */
  function showAsked(said: string) {
    if (shownThisTurn.current) {
      shownThisTurn.current = false;
      return;
    }
    const page = screenFor(said);
    if (!page || billRef.current.length || pendingRef.current) return;
    if (!isAdmin && !EMPLOYEE_PAGES.includes(page)) return;
    window.setTimeout(() => mounted.current && onOpen(page as TabId), 700);
  }

  // ---- speech-to-speech
  function stopConversation() {
    endTurn();
    conversation.current?.stop();
    conversation.current = null;
  }

  function startLive() {
    wake.current?.stop();
    setError(undefined);
    setPast("");
    hearing({ you: "", ai: "" });
    newTurn.current = true;
    conversation.current = startConversation(key, languageInfo(lang).speech, {
      onState: (state) => {
        if (state === "ended") {
          conversation.current = null;
          if (mounted.current) endTurn();
        }
        if (state === "listening") setGeminiProblem("");
        if (mounted.current) setLiveState(state);
      },
      onTranscript: (who, text) => {
        const fresh = newTurn.current && who === "you";
        if (fresh) {
          endTurn();
          if (!pendingRef.current) freshRequest();
        }
        if (who === "you") newTurn.current = false;
        heardTurn.current = who === "you" ? (fresh ? text : heardTurn.current + text) : heardTurn.current;
        hearing({ ...partialRef.current, [who]: partialRef.current[who] + text });
      },
      onFinal: (who, text) => {
        if (partialRef.current[who]) hearing({ ...partialRef.current, [who]: text });
      },
      onTurnEnd: () => {
        newTurn.current = true;
        endTurn();
        if (handsFree && isStopWord(heardTurn.current)) stopConversation();
        showAsked(heardTurn.current);
        heardTurn.current = "";
      },
      onShow: (view) => {
        shownThisTurn.current = true;
        note(`${t.views.screen}: ${t.views.title[view.view] ?? view.view}`);
        onShow(view);
      },
      onLookup: (what, detail) => {
        const step = { get_shop_data: t.stage.books, report: t.stage.report, get_news: t.stage.news, recall: t.stage.recall, show_on_screen: t.views.showing }[what];
        if (what === "show_on_screen") {
          if (step) note(step);
          return;
        }
        if (step) note(detail ? `${step}: ${localName(detail)}` : step);
      },
      onProposal: async (id, intent) => {
        const plan = await planned(intent);
        updatePending(undefined);
        setReply(undefined);
        setUnknown(undefined);
        setError(undefined);
        if (plan.kind === "confirm") {
          setMode(plan.payMode ?? "cash");
          updatePending({ ...plan, parser: "llm", liveId: id });
          const ask = plan.needPhone && !validPhone(plan.phone ?? "") ? ` ${t.dup.sayNumber}` : "";
          return { status: "needs_confirmation", message: plan.speech + ask };
        }
        const message = plan.kind === "answer" ? plan.speech : t.notUnderstood;
        if (plan.kind === "answer") setReply({ ...plan, parser: "llm" });
        if (intent.type === "bill") onWake(); // show the list
        if (plan.kind === "answer" && plan.page) return { status: "answer", message: `Done: the ${SCREEN_NAMES[plan.page] ?? plan.page} screen is open on the owner's screen now. Tell them briefly, and offer to explain it.` };
        return { status: plan.kind === "answer" ? "answer" : "not_possible", message };
      },
      onConfirm: async (id, said) => {
        if (pendingRef.current?.liveId !== id) return { status: "failed", message: t.nothingToConfirm };
        if (said && pendingRef.current.askMode) pickMode(said);
        return confirm(true);
      },
      onCorrect: async (card, fields) => {
        const plan = pendingRef.current;
        if (!plan || plan.liveId !== card) return { status: "failed", message: t.nothingToConfirm };
        const done: string[] = [];
        if (fields.name) {
          if (plan.editName === undefined) return { status: "failed", message: "This card's name is a saved record and cannot be changed here. Call shop_action again with the right name." };
          nameRef.current = fields.name;
          setPersonName(fields.name);
          done.push(`the name ${fields.name}`);
        }
        if (fields.phone) {
          if (!plan.needPhone) return { status: "failed", message: "This card has no mobile number box." };
          phoneRef.current = fields.phone;
          setPhone(fields.phone);
          done.push(`the mobile number ending ${numberKey(fields.phone).slice(-4)}`);
        }
        if (fields.code) {
          if (!plan.checkPhone || !phoneReady(phoneRef.current)) return { status: "failed", message: "There is no number on the card to check yet." };
          try {
            if (/^send$/i.test(fields.code)) {
              const sent = await sendCode(phoneRef.current);
              done.push(sent.sent_by === "demo" ? "a code shown on the screen (demo: no SMS is set up)" : `a code sent to the number ending ${sent.to.slice(-4)}`);
            } else {
              await verifyCode(phoneRef.current, fields.code);
              done.push("the code is right, so the number is checked");
            }
          } catch (reason) {
            return { status: "failed", message: (reason as Error).message };
          }
        }
        return { status: "updated", message: `The card now has ${done.join(", ")}. Read the card back and ask the owner to say yes.` };
      },
      onCancel: (id) => {
        if (pendingRef.current?.liveId !== id) return;
        updatePending(undefined);
        setReply({ text: t.cancelled, speech: t.cancelled });
      },
      onProblem: (problem) => {
        if (!mounted.current) return;
        if (problem !== "idle" && problem !== "ended" && problem !== "mic") setGeminiProblem(problem);
        setError(t.liveProblem(problem));
      },
    }, undefined, handsFree ? HANDS_FREE_IDLE_MS : undefined);
  }

  async function handle(raw: string) {
    const text = raw.trim();
    if (!text || busyRef.current) return;
    setPast("");
    say("you", text);
    setError(undefined);

    if (pendingRef.current) {
      const named = pendingRef.current.askMode ? modeIn(text) : undefined;
      if (named) pickMode(named);
      const decision = yesNo(text) ?? (named ? "confirm" : undefined);
      if (decision === "confirm" && pendingRef.current.tapOnly) return void say("ai", t.bill.tapOnly);
      if (decision) return void (decision === "confirm" ? await confirm() : cancel());
    }

    updateBusy(true);
    freshRequest();
    note(t.stage.understanding);
    let plan: Plan;
    let parser: ParserName;
    let figures = false; // a question about the shop's figures: the screen shows them too
    try {
      const open = billRef.current.length ? [{ said: "(a bill is open)", replied: `Open bill: ${billText(billRef.current, t)}`.slice(0, 800) }] : [];
      const intent = await api.parse(text, [...history.current.slice(open.length ? -2 : -3), ...open]);
      parser = intent.parser;
      setLlmError(intent.llm_error ?? undefined);
      if (intent.llm_error) setGeminiProblem(intent.llm_error);
      else if (intent.parser === "llm") setGeminiProblem("");
      if (intent.type === "confirm" || intent.type === "cancel") {
        updateBusy(false);
        if (intent.type === "confirm" && pendingRef.current?.tapOnly) return void say("ai", t.bill.tapOnly);
        if (pendingRef.current) return void (intent.type === "confirm" ? await confirm() : cancel());
        setReply({ text: t.nothingToConfirm, speech: "", parser });
        return;
      }
      plan = await planned(intent);
      figures = isAdmin && (intent.type === "question" || intent.type === "daily_summary");
    } catch (reason) {
      updateBusy(false);
      setError((reason as Error).message);
      return;
    }
    updateBusy(false);
    if (!mounted.current) return;

    // Background noise must not throw away a card that is waiting for "haan".
    if (plan.kind === "unknown" && pendingRef.current) {
      say("ai", t.sayYesNoShort);
      return;
    }

    updatePending(undefined);
    setReply(undefined);
    setUnknown(undefined);
    setAiReply(plan.kind === "unknown" ? plan.reply : undefined);
    const replied = plan.kind === "unknown" ? (plan.reply ?? "") : plan.text;
    history.current = [...history.current, { said: text, replied }].slice(-3);
    say("ai", plan.kind === "unknown" ? (plan.reply ?? t.notUnderstood) : plan.text);
    if (figures) {
      // "What were my sales last week?": answered here, and drawn on the screen if it is about figures.
      void api.screen({ question: text }).then((shown) => {
        if (mounted.current && shown.view) onShow(shown.view);
      }, () => {});
    } else if (plan.kind !== "confirm" && !(plan.kind === "answer" && plan.page)) showAsked(text);
    if (plan.kind === "unknown") {
      setUnknown(parser);
    } else if (plan.kind === "answer") {
      setReply({ ...plan, parser });
    } else {
      setMode(plan.payMode ?? "cash");
      updatePending({ ...plan, parser });
    }
  }

  /** The owner picked one of several people with the same name. */
  async function choose(intent: Intent) {
    const plan = await planned(intent);
    setReply(undefined);
    say("ai", plan.kind === "unknown" ? t.notUnderstood : plan.text);
    if (plan.kind === "confirm") setMode(plan.payMode ?? "cash");
    if (plan.kind === "confirm") updatePending({ ...plan, parser: "llm" });
    else if (plan.kind === "answer") setReply(plan);
  }

  /** A button on the bill does the same as saying it. */
  function billAction(bill_op: "remove" | "pay" | "account" | "clear", line?: BillLine) {
    updatePending(undefined);
    void choose({
      type: "bill", bill_op, item_id: line?.item_id ?? null, item: line?.name ?? null, items: [], customer: null, customer_id: null,
      qty: null, unit: null, amount: null, price: null, confidence: 1, parser: "rules", llm_error: null, reply: null,
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current) {
      if (typed.trim()) queued.current.push(typed);
    } else void handle(typed);
    setTyped("");
  }

  function describe(entry: Activity): string {
    if (entry.kind === "udhaar") return t.activityUdhaar(entry.customer ?? "");
    if (entry.kind === "payment") return t.activityPaid(entry.customer ?? "", entry.mode === "upi" ? t.upi : entry.mode === "discount" ? t.discount.word : t.cash);
    if (!entry.item || entry.qty === null) return t.counterSale;
    return t.activitySold(`${num(entry.qty)} ${t.units[entry.unit ?? ""] ?? entry.unit} ${entry.item}`);
  }

  const talking = liveState !== "ended";
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pending) card.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [pending]);
  const micLabel = talking ? t.liveStop : t.liveStart;
  const micText = { connecting: t.liveConnecting, listening: t.listening, speaking: withBotName(t.liveSpeaking), ended: canTalkLive ? t.liveStart : t.past.needKey }[liveState];

  function toggleMic() {
    if (talking) return stopConversation();
    if (canTalkLive) startLive();
  }
  toggle.current = toggleMic;

  // Wait for "Kanakku" whenever hands-free is on and nothing else is using the microphone. This shop's backend
  // recognises the word in anyone's voice; without it, the browser's own speech service is tried.
  const onServer = Boolean(health?.wake_word);
  useEffect(() => {
    if (!handsFree || !activated || !canTalkLive || talking || busy) return;
    const woke = (rest = "") => {
      beep();
      onWake();
      toggle.current();
      if (rest) {
        say("you", rest);
        conversation.current?.said(rest);
      }
    };
    const blocked = (reason: string) => {
      chooseHandsFree(false);
      setError(reason === "audio-capture" ? t.voice.noMic : t.voice.notAllowed);
    };
    setWakeHeard("");
    const waiting = onServer ? listenForKanakku(woke, blocked, setWakeHeard) : listenForWake(lang, () => woke(), blocked, setWakeHeard);
    wake.current = waiting;
    return waiting.stop;
  }, [handsFree, activated, canTalkLive, talking, busy, lang, t, onServer]);

  // A button pressed before this screen was made (it is made again when the language changes) is already answered:
  // starting from 0 would start a conversation by itself.
  const answered = useRef(talkRequest);
  useEffect(() => {
    if (talkRequest === answered.current || !canTalkLive) return;
    answered.current = talkRequest;
    if (!conversation.current) startLive();
  }, [talkRequest, canTalkLive]);

  const earlier = past ? (older.data ?? []) : log;
  const lines = past ? earlier : [
    ...earlier,
    ...(["you", "ai"] as const).filter((who) => partial[who]).map((who) => ({ who, text: partial[who] })),
  ];
  useEffect(() => {
    chatBox.current?.scrollTo({ top: chatBox.current.scrollHeight, behavior: "smooth" });
  }, [log, partial, older.data, showLog]);

  // The latest words from each side, shown large; the rest is in the transcript.
  const lastYou = partial.you || [...log].reverse().find((line) => line.who === "you")?.text;
  const lastSaid = partial.ai || [...log].reverse().find((line) => line.who === "ai")?.text;
  const caption = lastSaid && ![pending?.text, reply?.text, aiReply, unknown ? t.notUnderstood : undefined].includes(lastSaid) ? lastSaid : undefined;
  const talkedAbout = trail.length || partial.you || partial.ai ? `${lastYou ?? ""} ${lastSaid ?? ""}` : "";
  const named = mentioned(people ?? [], talkedAbout);
  const shownPeople = focus.customer ? (people ?? []).filter((c) => c.id === focus.customer) : named.length <= 2 ? named : [];
  const shownItems = focus.items.length ? (products ?? []).filter((i) => focus.items.includes(i.id)) : mentioned(products ?? [], talkedAbout);

  // Space bar starts and stops the microphone, except while typing or on another control.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!visibleRef.current || event.code !== "Space" || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target as HTMLElement;
      // The menu button that opened this screen still has the focus, so it does not count.
      if (target.closest("input, textarea, select, a, summary, [contenteditable], button:not([data-tab])")) return;
      event.preventDefault();
      target.blur();
      toggle.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
    <div hidden={!visible} className="page lg:flex lg:h-full lg:flex-col">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="min-w-0 text-2xl font-extrabold">{withBotName(t.talkTitle)}</h2>
        <button type="button" onClick={() => setShowLog(true)} className="flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold">
          <History className="size-4" /> {t.stage.transcript}
        </button>
      </div>

      <div className="lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-1 lg:gap-5">
        <section aria-label={t.stage.screen} className="hero flex flex-col gap-4 rounded-3xl border border-slate-200 p-4 shadow-sm lg:min-h-0 lg:p-5">
          <div tabIndex={0} role="group" aria-label={t.stage.working} className="space-y-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {!trail.length && !pending && !reply && !unknown && !bill.length && !talking && !error && (
            <div className="flex h-full flex-col items-center justify-center gap-3 py-6 text-center">
              <p className="max-w-sm text-slate-600">{t.stage.idle}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {(isAdmin ? t.examples : t.examples.slice(0, 3)).map((example) => (
                  <button key={example} type="button" onClick={() => void handle(example)} className="min-h-11 rounded-full border border-slate-300 bg-white px-4 py-2 font-semibold">{example}</button>
                ))}
              </div>
            </div>
          )}
          {bill.length > 0 && <BillCard bill={bill} onRemove={(line) => billAction("remove", line)} onAction={(op) => billAction(op)} />}
        {(lastYou || caption) && (trail.length > 0 || talking) && (
          <div className="rise space-y-2">
            {lastYou && <p className="text-slate-600"><span className="text-xs font-bold uppercase">{t.stage.you}</span><br />“{lastYou}”</p>}
            {caption && <p data-testid="ai-caption" className="whitespace-pre-line rounded-2xl border border-slate-200 bg-white p-4 text-lg font-medium">{caption}</p>}
          </div>
        )}
        <ErrorNote message={error} />
        {llmError && !busy && (
          <p data-testid="llm-error" role="status" className="rounded-xl bg-amber-100 p-3 font-medium text-amber-900">
            {t.geminiProblem(llmError)} {t.usedRules}
          </p>
        )}
        {busy && <Loading label={t.understanding} />}
        {pending && (
          <div ref={card} className="scroll-mb-24">
          <Card className="rise !border-2 !border-brand">
            <ParserBadge parser={pending.parser} />
            <p className="my-3 text-2xl font-bold leading-snug">{pending.editName && personName.trim() ? pending.text.split(pending.editName).join(personName.trim()) : pending.text}</p>
            {pending.editName !== undefined && (
              <label className="mb-2 block">
                <span className="mb-1 block text-sm font-semibold text-slate-700">{t.dup.nameAsk}</span>
                <input value={personName} onChange={(e) => setPersonName(e.target.value)} maxLength={60} autoComplete="off" className="min-h-12 w-full rounded-xl border border-slate-300 px-3 text-lg outline-none focus:border-brand" />
              </label>
            )}
            {pending.needPhone && (
              <input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" maxLength={25} placeholder={t.dup.phoneAsk} aria-label={t.dup.phoneAsk} className="mb-3 min-h-12 w-full rounded-xl border border-slate-300 px-3 text-lg outline-none focus:border-brand" />
            )}
            {pending.checkPhone && <PhoneCheck phone={phone} />}
            {pending.askMode && (
              <div className="mb-3 grid grid-cols-2 gap-2">
                {(["cash", "upi"] as const).map((option) => (
                  <button
                    key={option}
                    onClick={() => setMode(option)}
                    aria-pressed={mode === option}
                    className={`min-h-11 rounded-xl border-2 font-bold ${mode === option ? "border-brand bg-white text-brand-dark" : "border-transparent bg-white/60 text-slate-600"}`}
                  >
                    {option === "cash" ? t.cash : t.upi}
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <button onClick={() => void confirm()} disabled={(pending.needPhone && !validPhone(phone)) || (pending.editName !== undefined && !personName.trim()) || (pending.checkPhone && otpOn.current && !isChecked(phone))} className="disabled:opacity-50 flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand text-lg font-bold text-white">
                <Check /> {t.confirm}
              </button>
              <button onClick={cancel} className="flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white text-lg font-bold">
                <X /> {t.cancel}
              </button>
            </div>
            <p className="mt-2 text-center text-sm text-slate-600">{t.sayYesNo}</p>
          </Card>
          </div>
        )}

        {reply && (
          <Card className="rise">
            {reply.parser && <ParserBadge parser={reply.parser} />}
            <p className="mt-2 whitespace-pre-line text-xl font-semibold">{reply.text}</p>
            {reply.choices?.map((choice) => (
              <button
                key={choice.label}
                onClick={() => void choose(choice.intent)}
                className="mt-2 flex min-h-12 w-full items-center rounded-xl border-2 border-brand px-4 text-left font-bold text-brand-dark"
              >
                {choice.label}
              </button>
            ))}
            {reply.link && <div className="mt-3"><WhatsAppLink href={reply.link}>{t.msg.open}</WhatsAppLink></div>}
            {reply.orders?.map((order) => (
              <div key={order.id} className="mt-3">
                <WhatsAppLink href={order.whatsapp_url}>WhatsApp: {order.distributor_name}</WhatsAppLink>
              </div>
            ))}
          </Card>
        )}

        {unknown && (
          <Card className="rise">
            <ParserBadge parser={unknown} />
            <p className="my-2 text-xl font-bold">{aiReply ?? t.notUnderstood}</p>
            <div className="flex flex-wrap gap-2">
              {(isAdmin ? t.examples : t.examples.slice(0, 3)).map((example) => (
                <button
                  key={example}
                  onClick={() => {
                                    void handle(example);
                  }}
                  className="min-h-11 rounded-full border-2 border-brand px-4 py-2 text-left font-semibold text-brand-dark"
                >
                  {example}
                </button>
              ))}
            </div>
          </Card>
        )}

          <DataScreen customers={shownPeople} items={shownItems} version={version} />
          </div>
          <form onSubmit={submit} className="flex gap-2">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={t.typeHere}
          aria-label={t.typeCommand}
          className="min-h-13 min-w-0 flex-1 rounded-xl border border-slate-300 px-4 text-lg outline-none focus:border-brand"
        />
        <button type="submit" aria-label={t.send} className="flex min-h-13 w-14 items-center justify-center rounded-xl bg-brand text-white">
          <SendHorizontal />
        </button>
      </form>
        </section>

        <aside className="mt-4 space-y-4 lg:mt-0 lg:flex lg:min-h-0 lg:flex-col lg:gap-4 lg:space-y-0">
        <section data-testid="trail" className="shrink-0 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-lg font-bold">{t.stage.working}</h2>
          {trail.length === 0 && <p className="flex items-center gap-2 text-slate-600"><span className="size-2.5 rounded-full bg-green-600" />{t.stage.ready}</p>}
          <ol className="space-y-3">
            {trail.map((step, i) => {
              const running = i === trail.length - 1 && (busy || step === t.stage.waiting || liveState === "connecting");
              return (
                <li key={`${i}${step}`} className="rise flex items-start gap-3 font-medium">
                  {running ? <LoaderCircle className="mt-0.5 size-5 shrink-0 animate-spin text-brand-dark" /> : <CircleCheck className="mt-0.5 size-5 shrink-0 text-green-700" />}
                  <span className="min-w-0 break-words">{step}</span>
                </li>
              );
            })}
          </ol>
        </section>

        <section aria-label={sideTab === "stock" || !isAdmin ? t.glance.title : t.statsTitle} className="flex flex-col rounded-3xl border border-slate-200 bg-white p-5 shadow-sm max-lg:max-h-[32rem] lg:min-h-0 lg:flex-1">
          {isAdmin ? (
            <div role="tablist" aria-label={t.glance.tabs} className="mb-3 grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
              {(["stock", "today"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={sideTab === tab}
                  onClick={() => setSideTab(tab)}
                  className={`min-h-10 rounded-lg px-2 text-sm font-bold transition-colors ${sideTab === tab ? "bg-white text-brand-dark shadow-sm" : "text-slate-600"}`}
                >
                  {tab === "stock" ? t.glance.title : t.statsTitle}
                </button>
              ))}
            </div>
          ) : (
            <h2 className="mb-3 text-lg font-bold">{t.glance.title}</h2>
          )}
          {(sideTab === "stock" || !isAdmin) && <StockGlance items={products} />}
        {isAdmin && sideTab === "today" && (
        <div tabIndex={0} role="tabpanel" aria-label={t.statsTitle} className="min-h-0 flex-1 overflow-y-auto">
      <ErrorNote message={todayError} />
      {!today && !todayError && <Loading />}
      {today && (
        <>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: t.sales, value: today.total_sales, style: "bg-brand-soft text-brand-dark" },
              { label: t.udhaarGiven, value: today.udhaar_given, style: "bg-red-50 text-red-700" },
              { label: t.collected, value: today.payments_collected, style: "bg-green-50 text-green-700" },
            ].map((stat) => (
              <div key={stat.label} className={`rounded-2xl p-3 ${stat.style}`}>
                <p className="text-sm font-medium">{stat.label}</p>
                <p className="text-xl font-extrabold">{inr(stat.value)}</p>
              </div>
            ))}
          </div>

          <SectionTitle>{t.recent}</SectionTitle>
          {today.recent_activity.length === 0 && <p className="text-slate-600">{t.noEntries}</p>}
          <ul className="divide-y divide-slate-100">
            {today.recent_activity.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-semibold">{describe(entry)}</p>
                  <p className="text-sm text-slate-600">{when(entry.created_at, languageInfo(lang).locale)}</p>
                </div>
                <p className={`shrink-0 text-lg font-bold ${entry.kind === "udhaar" ? "text-red-600" : entry.kind === "payment" ? "text-green-700" : "text-slate-900"}`}>
                  {inr(entry.amount)}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
        </div>
        )}
        </section>
        </aside>
      </div>
    </div>

    <div ref={drag.box} style={drag.style} className="pointer-events-none fixed bottom-20 right-3 z-30 flex items-end gap-2 lg:bottom-5 lg:right-6 lg:w-40 lg:flex-col lg:items-center">
      {(visible || talking) && (
        <div className={`rise pointer-events-auto max-w-[13rem] rounded-2xl border border-slate-200 bg-white p-2 text-center shadow-xl lg:max-w-none`}>
          <p data-testid="mic-state" aria-live="polite" className={`${talking || canTalkLive ? "" : "sr-only lg:not-sr-only"} text-xs font-semibold leading-snug`}>{micText}</p>
          {canTalkLive && <p className="hidden text-xs text-slate-600 lg:[@media(min-height:46rem)]:block">{t.spaceHint}</p>}
          {canTalkLive && (wakeSupported() || typeof AudioWorkletNode !== "undefined") && (
            <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 text-sm font-semibold">
              <input type="checkbox" role="switch" checked={handsFree} onChange={(e) => chooseHandsFree(e.target.checked)} className="size-5 accent-brand" />
              {t.handsFree}
            </label>
          )}
          {handsFree && <p role="status" className="text-xs text-brand-dark">{withBotName(activated || talking ? t.handsFreeHint : t.clickToListen)}</p>}
          {handsFree && !talking && wakeHeard && <p data-testid="wake-heard" className="max-w-36 truncate text-xs text-slate-600">{`“${wakeHeard}”`}</p>}
        </div>
      )}
      <div className="pointer-events-auto relative shrink-0">
        {talking && <span className="mic-ring absolute inset-0 rounded-full bg-brand" />}
        <button
          onPointerDown={drag.onPointerDown}
          onClick={() => {
            if (drag.wasDrag()) return;
            if (!visible) onWake(); // show the screen that goes with the conversation
            toggleMic();
          }}
          aria-disabled={visible && !canTalkLive}
          aria-label={micLabel}
          className="relative flex size-20 items-center justify-center rounded-full bg-[#fbbf24] shadow-xl ring-4 ring-brand-soft transition-transform hover:scale-105 active:scale-95 touch-none cursor-grab aria-disabled:opacity-60 active:cursor-grabbing lg:size-24"
        >
          <Bot state={liveState === "speaking" ? "speaking" : talking ? "listening" : "idle"} className="pointer-events-none size-16 lg:size-20" />
        </button>
      </div>
    </div>

      {showLog && (
        <>
          <button type="button" tabIndex={-1} aria-hidden="true" onClick={closeLog} className={`${closing ? "fade-out" : "fade-in"} fixed inset-0 z-30 cursor-default bg-black/50 active:!transform-none`} />
          <div role="dialog" aria-label={t.stage.transcript} className={`${closing ? "slide-out" : "slide-in"} fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-slate-200 bg-white p-4 shadow-2xl`}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xl font-extrabold">{t.stage.transcript}</h2>
              <button type="button" onClick={closeLog} aria-label={t.dup.close} className="flex size-11 items-center justify-center rounded-xl border border-slate-300">
                <X />
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select value={past} onChange={(e) => setPast(e.target.value)} aria-label={t.past.history} className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-2 text-sm font-semibold">
                <option value="">{t.past.now}</option>
                {days.data?.map((d) => (
                  <option key={`${d.day}|${d.user_id}`} value={`${d.day}|${d.user_id}`}>{d.day} · {d.user}</option>
                ))}
              </select>
              <button type="button" onClick={() => void downloadFile(past ? `/chat/transcript.txt?day=${past.split("|")[0]}&user_id=${past.split("|")[1]}` : "/chat/transcript.txt").catch((e: Error) => setError(e.message))} className="min-h-11 rounded-xl border-2 border-slate-300 px-3 text-sm font-bold">
                {t.past.download}
              </button>
            </div>
            <div ref={chatBox} tabIndex={0} aria-label={t.past.history} role="region" className="mt-3 min-h-0 flex-1 overflow-y-auto border-t border-slate-200 py-3">
              <div role="log" className="flex flex-col gap-3">
                {lines.length === 0 && <p className="text-center text-slate-600">{t.past.empty}</p>}
                {lines.map((line, i) => (
                  <p key={i} className={`max-w-[90%] shrink-0 whitespace-pre-line rounded-2xl px-4 py-3 ${line.who === "you" ? "self-end bg-slate-100" : "self-start border border-slate-200 font-medium"}`}>
                    {line.who === "you" ? `“${line.text}”` : line.text}
                  </p>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
