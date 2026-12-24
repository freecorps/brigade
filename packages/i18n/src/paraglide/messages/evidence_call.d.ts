export type LocalizedString = import('../runtime.js').LocalizedString;
export type Evidence_CallInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Evidence_CallInputs */
/**
* | output |
* | --- |
* | "Call sent" |
*
* @param {Evidence_CallInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const evidence_call: ((inputs?: Evidence_CallInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_CallInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
