export type LocalizedString = import('../runtime.js').LocalizedString;
export type Evidence_OpenInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Evidence_OpenInputs */
/**
* | output |
* | --- |
* | "Opened by responder" |
*
* @param {Evidence_OpenInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const evidence_open: ((inputs?: Evidence_OpenInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_OpenInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
