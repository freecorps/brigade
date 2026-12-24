export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_StartInputs = {
    zone: NonNullable<unknown>;
};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{ zone: NonNullable<unknown> }} Preview_StartInputs */
/**
* | output |
* | --- |
* | "Start ({zone})" |
*
* @param {Preview_StartInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const preview_start: ((inputs: Preview_StartInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_StartInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
