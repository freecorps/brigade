export type LocalizedString = import('../runtime.js').LocalizedString;
export type Evidence_ReceivedInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Evidence_ReceivedInputs */
/**
* | output |
* | --- |
* | "Received by phone" |
*
* @param {Evidence_ReceivedInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const evidence_received: ((inputs?: Evidence_ReceivedInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_ReceivedInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
