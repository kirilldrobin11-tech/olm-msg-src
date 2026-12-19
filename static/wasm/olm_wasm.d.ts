/* tslint:disable */
/* eslint-disable */

/**
 * Result of inbound session creation: the session and first plaintext.
 */
export class InboundSession {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    plaintext(): string;
    /**
     * Move the session out of this result. Can be called once.
     */
    take_session(): OlmSession;
}

/**
 * An Olm account: identity keys plus one-time keys.
 */
export class OlmAccount {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Create an inbound session from a received pre-key message.
     */
    create_inbound_session(identity_key_b64: string, message_type: number, body_b64: string): InboundSession;
    /**
     * Create an outbound session from the peer's identity and one-time keys.
     */
    create_outbound_session(identity_key_b64: string, one_time_key_b64: string): OlmSession;
    curve25519_key(): string;
    ed25519_key(): string;
    static from_pickle(pickle: string, key_b64: string): OlmAccount;
    /**
     * Generate `count` one-time keys and return all unpublished keys as JSON.
     */
    generate_one_time_keys(count: number): string;
    /**
     * Identity keys as JSON: `{ "curve25519": "...", "ed25519": "..." }`.
     */
    identity_keys(): string;
    mark_keys_as_published(): void;
    max_number_of_one_time_keys(): number;
    constructor();
    /**
     * Return the currently unpublished one-time keys as JSON.
     */
    one_time_keys(): string;
    /**
     * Encrypt the account pickle with a 32-byte key supplied as base64.
     */
    pickle(key_b64: string): string;
    /**
     * Sign a UTF-8 message with the Ed25519 fingerprint key.
     */
    sign(message: string): string;
    stored_one_time_key_count(): number;
}

/**
 * A one-to-one Olm session (Double Ratchet state).
 */
export class OlmSession {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Decrypt a message body supplied as base64.
     */
    decrypt(message_type: number, body_b64: string): string;
    /**
     * Encrypt plaintext; returns JSON `{ "type": 0|1, "body": "<base64>" }`.
     */
    encrypt(plaintext: string): string;
    static from_pickle(pickle: string, key_b64: string): OlmSession;
    has_received_message(): boolean;
    pickle(key_b64: string): string;
    session_id(): string;
}

/**
 * SHA-256 fingerprint of an Ed25519 key, formatted as 8 groups of 4 hex.
 */
export function fingerprint(ed25519_key_b64: string): string;

/**
 * Verify an Ed25519 signature produced by `OlmAccount::sign`.
 */
export function verify_signature(ed25519_key_b64: string, message: string, signature_b64: string): boolean;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_inboundsession_free: (a: number, b: number) => void;
    readonly __wbg_olmaccount_free: (a: number, b: number) => void;
    readonly __wbg_olmsession_free: (a: number, b: number) => void;
    readonly fingerprint: (a: number, b: number) => [number, number, number, number];
    readonly inboundsession_plaintext: (a: number) => [number, number];
    readonly inboundsession_take_session: (a: number) => [number, number, number];
    readonly olmaccount_create_inbound_session: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly olmaccount_create_outbound_session: (a: number, b: number, c: number, d: number, e: number) => [number, number, number];
    readonly olmaccount_curve25519_key: (a: number) => [number, number];
    readonly olmaccount_ed25519_key: (a: number) => [number, number];
    readonly olmaccount_from_pickle: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly olmaccount_generate_one_time_keys: (a: number, b: number) => [number, number, number, number];
    readonly olmaccount_identity_keys: (a: number) => [number, number, number, number];
    readonly olmaccount_mark_keys_as_published: (a: number) => void;
    readonly olmaccount_max_number_of_one_time_keys: (a: number) => number;
    readonly olmaccount_new: () => number;
    readonly olmaccount_one_time_keys: (a: number) => [number, number, number, number];
    readonly olmaccount_pickle: (a: number, b: number, c: number) => [number, number, number, number];
    readonly olmaccount_sign: (a: number, b: number, c: number) => [number, number];
    readonly olmaccount_stored_one_time_key_count: (a: number) => number;
    readonly olmsession_decrypt: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly olmsession_encrypt: (a: number, b: number, c: number) => [number, number, number, number];
    readonly olmsession_from_pickle: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly olmsession_has_received_message: (a: number) => number;
    readonly olmsession_pickle: (a: number, b: number, c: number) => [number, number, number, number];
    readonly olmsession_session_id: (a: number) => [number, number];
    readonly verify_signature: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number];
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
