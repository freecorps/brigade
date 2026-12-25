export type LocalizedString = import('../runtime.js').LocalizedString;
export type Coverage_PlanInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Coverage_PlanInputs */
/**
* | output |
* | --- |
* | "Plan my coverage" |
*
* @param {Coverage_PlanInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const coverage_plan: ((inputs?: Coverage_PlanInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Coverage_PlanInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
