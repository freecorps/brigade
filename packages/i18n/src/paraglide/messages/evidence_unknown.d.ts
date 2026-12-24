export type LocalizedString = import('../runtime.js').LocalizedString;
export type Evidence_UnknownInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Evidence_UnknownInputs */
/**
* | output |
* | --- |
* | "Unknown" |
*
* @param {Evidence_UnknownInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const evidence_unknown: ((inputs?: Evidence_UnknownInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_UnknownInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
