export type LocalizedString = import('../runtime.js').LocalizedString;
export type Web_Update_StateInputs = {
    state: NonNullable<unknown>;
};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{ state: NonNullable<unknown> }} Web_Update_StateInputs */
/**
* | state | output |
* | --- | --- |
* | "queued" | "Incident update queued in this tab. Waiting for the server." |
* | "temporary" | "Keep this tab open. Brigade could not save the update for a reload." |
* | "expired" | "A saved update expired. Check the timeline before posting again." |
* | "refused" | "A saved update was refused. Check the timeline and your access." |
* | * | "Server confirmed the saved update." |
*
* @param {Web_Update_StateInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const web_update_state: ((inputs: Web_Update_StateInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Web_Update_StateInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
