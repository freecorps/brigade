export type LocalizedString = import('../runtime.js').LocalizedString;
export type Evidence_ElapsedInputs = {
    seconds: NonNullable<unknown>;
};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{ seconds: NonNullable<unknown> }} Evidence_ElapsedInputs */
/**
* | output |
* | --- |
* | "{seconds} s until acknowledgment" |
*
* @param {Evidence_ElapsedInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const evidence_elapsed: ((inputs: Evidence_ElapsedInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Evidence_ElapsedInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
