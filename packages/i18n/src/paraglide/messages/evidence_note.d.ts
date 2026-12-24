export type LocalizedString = import('../runtime.js').LocalizedString;
export type Evidence_NoteInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Evidence_NoteInputs */
/**
* | output |
* | --- |
* | "Times show the earliest recorded sends and receipt for this response cycle. The acknowledgment channel is unknown." |
*
* @param {Evidence_NoteInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const evidence_note: ((inputs?: Evidence_NoteInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_NoteInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
