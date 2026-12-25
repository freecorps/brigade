export type LocalizedString = import('../runtime.js').LocalizedString;
export type Evidence_PushInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Evidence_PushInputs */
/**
* | output |
* | --- |
* | "Notification sent" |
*
* @param {Evidence_PushInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const evidence_push: ((inputs?: Evidence_PushInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_PushInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
