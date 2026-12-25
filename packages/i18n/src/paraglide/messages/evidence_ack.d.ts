export type LocalizedString = import('../runtime.js').LocalizedString;
export type Evidence_AckInputs = {
    name: NonNullable<unknown>;
};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{ name: NonNullable<unknown> }} Evidence_AckInputs */
/**
* | output |
* | --- |
* | "Acknowledged by {name}" |
*
* @param {Evidence_AckInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const evidence_ack: ((inputs: Evidence_AckInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_AckInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
