export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_RoundInputs = {
    round: NonNullable<unknown>;
};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{ round: NonNullable<unknown> }} Preview_RoundInputs */
/**
* | output |
* | --- |
* | "Round {round}" |
*
* @param {Preview_RoundInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_round: ((inputs: Preview_RoundInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_RoundInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
