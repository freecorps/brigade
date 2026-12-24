export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_NoteInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Preview_NoteInputs */
/**
* | output |
* | --- |
* | "Assumes an automated alert, current registrations and no acknowledgment or early delivery failure." |
*
* @param {Preview_NoteInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_note: ((inputs?: Preview_NoteInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_NoteInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
