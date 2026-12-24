export type LocalizedString = import('../runtime.js').LocalizedString;
export type Auth_Incident_WorkspaceInputs = {
    number: NonNullable<unknown>;
};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{ number: NonNullable<unknown> }} Auth_Incident_WorkspaceInputs */
/**
* | output |
* | --- |
* | "Choose a workspace for INC-{number}" |
*
* @param {Auth_Incident_WorkspaceInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const auth_incident_workspace: ((inputs: Auth_Incident_WorkspaceInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Auth_Incident_WorkspaceInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
