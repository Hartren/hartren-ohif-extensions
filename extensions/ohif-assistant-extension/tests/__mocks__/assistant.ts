export const created: any[] = [];
/** userTurns: the client has onUserTurn (assistant-js 2.6.0+). Off by default: older clients. */
export const control = { throwOnCreate: false, omitRecognition: false, userTurns: false };

export default class Assistant {
  options: any;
  enableCalls: boolean[] = [];
  /** Private, as in assistant-js 2.3.0+. Public state is getState() only. */
  #isListening = false;
  #isMuted = true;
  #micState: 'off' | 'listening' | 'speaking' | 'paused' | 'error' = 'off';
  #destroyed = false;
  /** Test stand-in for assistant-js 2.4.2 CustomSpeechRecognition._connectGen. Not a public package field. */
  transportGeneration = 0;
  /** Successful startListening calls that opened a transport (a stand-in for getUserMedia). */
  getUserMediaCalls = 0;
  liveStreams = 0;
  maxLiveStreams = 0;
  /** When true, the next startListening turns the mic on now and fails later, like assistant-js. */
  failNextStart = false;
  /** Settles when the scheduled failNextStart error has been emitted. */
  pendingFailure: Promise<void> | null = null;
  sessionId: string | null = null;
  resultHandlers: Array<(e: { result: string }) => void> = [];
  recognitionHandlers: Array<(e: { transcript: string; timestamp: number }) => void> = [];
  constructor(options: any) {
    if (control.throwOnCreate) {
      throw new Error('init failed');
    }
    this.options = options;
    this.#isMuted = options?.muted !== false;
    if (control.omitRecognition) {
      // An older client has no speech-result callback. undefined hides the prototype method.
      this.onRecognitionResult = undefined as any;
    }
    if (!control.userTurns) {
      // Before assistant-js 2.6.0 there is no onUserTurn. undefined hides the prototype method.
      this.onUserTurn = undefined as any;
    }
    created.push(this);
  }
  onResult(handler: (e: { result: string }) => void) {
    this.resultHandlers.push(handler);
  }
  emitResult(e: { result: string }) {
    this.resultHandlers.forEach(h => h(e));
  }
  onRecognitionResult(handler: (e: { transcript: string; timestamp: number }) => void) {
    this.recognitionHandlers.push(handler);
  }
  emitRecognition(e: { transcript: string; timestamp: number }, generation?: number) {
    // Same as assistant-js 2.4.2: a socket message is ignored when its _connectGen
    // is no longer current (stop() or a newer _connect()). Hosts only ever see
    // { transcript, timestamp }.
    if (generation != null && generation !== this.transportGeneration) return;
    this.recognitionHandlers.forEach(h => h({ transcript: e.transcript, timestamp: e.timestamp }));
  }
  userTurnHandlers: Array<(turn: any) => void> = [];
  onUserTurn(handler: (turn: any) => void) {
    this.userTurnHandlers.push(handler);
    return () => { this.userTurnHandlers = this.userTurnHandlers.filter(h => h !== handler); };
  }
  /** Test hook: the turn assistant-js sends (the grouped text, as addMessage got it). */
  emitUserTurn(turn: { text: string; spokenText?: string; fromVoice?: boolean; clearLast?: boolean; sessionId?: string | null }) {
    const spokenText = turn.spokenText ?? turn.text;
    const full = { fromVoice: spokenText === turn.text, clearLast: false, sessionId: this.sessionId, ...turn, spokenText };
    this.userTurnHandlers.forEach(h => h(full));
  }
  interimHandlers: Array<(e: { transcript: string; timestamp?: number }) => void> = [];
  onInterimRecognitionResult(handler: (e: { transcript: string; timestamp?: number }) => void) {
    this.interimHandlers.push(handler);
  }
  emitInterim(e: { transcript: string; timestamp?: number }, generation?: number) {
    if (generation != null && generation !== this.transportGeneration) return;
    this.interimHandlers.forEach(h => h({ transcript: e.transcript, timestamp: e.timestamp }));
  }
  stateHandlers: Array<(state: any) => void> = [];
  onStateChange(handler: (state: any) => void) {
    this.stateHandlers.push(handler);
  }
  /** Test hook: the client changes its mic state on its own (e.g. it pauses the mic). */
  emitMicState(micState: 'off' | 'listening' | 'speaking' | 'paused' | 'error') {
    this.#micState = micState;
    this.stateHandlers.forEach(h => h(this.getState()));
  }
  errorHandlers: Array<(e: any) => void> = [];
  onError(handler: (e: any) => void) {
    this.errorHandlers.push(handler);
  }
  emitError(e: any) {
    this.errorHandlers.forEach(h => h(e));
  }
  setSession(id: string) { this.sessionId = id; }
  addMessage() {}
  /** { isListening, isMuted, micState } is the public contract. Private fields are not exposed. */
  getState() {
    return { isListening: this.#isListening, isMuted: this.#isMuted, micState: this.#micState };
  }
  startListening() {
    if (this.#destroyed) return;
    if (this.failNextStart) {
      this.failNextStart = false;
      // Same as assistant-js 2.4.2: startListening turns the mic on now; the socket fails later.
      if (!this.#isListening) {
        this.#isListening = true;
        this.#micState = 'listening';
        this.transportGeneration += 1;
        this.liveStreams += 1;
        if (this.liveStreams > this.maxLiveStreams) this.maxLiveStreams = this.liveStreams;
        if (typeof this.getState === 'function') this.stateHandlers.forEach(h => h(this.getState()));
      }
      this.pendingFailure = Promise.resolve().then(() => {
        this.#isListening = false;
        this.#micState = 'error';
        if (this.liveStreams > 0) this.liveStreams -= 1;
        this.emitError({ code: 'transcription-failed', message: 'Dictation is unavailable: the speech service could not be reached. Please try again later.' });
        if (typeof this.getState === 'function') this.stateHandlers.forEach(h => h(this.getState()));
      });
      return;
    }
    // SpeechRecognitionService.startRecognition runs only when recognition is not already in progress.
    if (this.#isListening) {
      return;
    }
    this.#isListening = true;
    this.#micState = 'listening';
    this.transportGeneration += 1;
    this.getUserMediaCalls += 1;
    this.liveStreams += 1;
    if (this.liveStreams > this.maxLiveStreams) this.maxLiveStreams = this.liveStreams;
    if (typeof this.getState === 'function') this.stateHandlers.forEach(h => h(this.getState()));
  }
  enable(enabled = true) {
    this.enableCalls.push(enabled);
  }
  stopListening() {
    if (this.#isListening && this.liveStreams > 0) this.liveStreams -= 1;
    this.#isListening = false;
    if (this.#micState !== 'error' && this.#micState !== 'off') this.#micState = 'paused';
    if (typeof this.getState === 'function') this.stateHandlers.forEach(h => h(this.getState()));
  }
  mute() { this.#isMuted = true; }
  unMute() { this.#isMuted = false; }
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#isListening = false;
    this.#micState = 'off';
  }
}
