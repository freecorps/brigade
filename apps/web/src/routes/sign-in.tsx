import { m } from "@freecorps/brigade-i18n";
import { createFileRoute, Link, Navigate, useLocation, useNavigate } from "@tanstack/react-router";
import { EyeIcon, EyeOffIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AuthPage } from "@/components/auth-page";
import { usePreferences } from "@/components/preferences";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import {
  authClient,
  authErrorMessage,
  checkSignIn,
  type FieldErrors,
  type SignInField,
  useSignUpMode,
} from "@/lib/auth";
import { isInvitationId } from "@/lib/invitations";
import { readIncident, incidentChoices, type IncidentReturn } from "@/lib/incident-return";
import { loadWorkspaces, pickWorkspace, type Membership } from "@/lib/workspaces";
import { usePageTitle } from "@/lib/page-title";

/** `?invitation=inv_…`: signing in to answer that invitation, which the page goes back to. */
export const Route = createFileRoute("/sign-in")({
  component: SignIn,
  validateSearch: (search: Record<string, unknown>): { invitation?: string } =>
    isInvitationId(search.invitation) ? { invitation: search.invitation } : {},
});

function SignIn() {
  usePreferences();
  usePageTitle(m.page_title_sign_in());
  const navigate = useNavigate();
  const { invitation } = Route.useSearch();
  const stored = useLocation({ select: (location) => location.state.incident });
  const incident = invitation ? undefined : readIncident(stored);
  const session = authClient.useSession();
  const signUpMode = useSignUpMode();
  const [values, setValues] = useState<Record<SignInField, string>>({ email: "", password: "" });
  const [errors, setErrors] = useState<FieldErrors<SignInField>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [visible, setVisible] = useState(false);
  const refs = { email: useRef<HTMLInputElement>(null), password: useRef<HTMLInputElement>(null) };

  // Also handles a session restored in another tab.
  if (session.data && !busy) {
    if (incident) return <ResumeIncident key={session.data.user.id} target={incident} />;
    return invitation ? (
      <Navigate to="/invitations/$id" params={{ id: invitation }} replace />
    ) : (
      <Navigate to="/" replace />
    );
  }

  const set = (field: SignInField) => (value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    if (errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
    // The server's answer was about what was there before; an edit is a new attempt.
    setFailure(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending.current) return;
    const found = checkSignIn(values);
    setErrors(found);
    setFailure(null);
    const first = (["email", "password"] as const).find((field) => found[field]);
    if (first) {
      const input = refs[first].current;
      requestAnimationFrame(() => {
        if (!input?.isConnected) return;
        input.focus({ preventScroll: true });
        input.scrollIntoView({ block: "center" });
      });
      return;
    }
    sending.current = true;
    setBusy(true);
    let retryAfter: string | null = null;
    try {
      const { error } = await authClient.signIn.email({
        email: values.email.trim(),
        password: values.password,
        fetchOptions: {
          onError: ({ response }) => {
            retryAfter =
              response.headers.get("Retry-After") ?? response.headers.get("X-Retry-After");
          },
        },
      });
      if (error) {
        setFailure(authErrorMessage({ ...error, retryAfter }, "sign-in"));
        setBusy(false);
        return;
      }
      if (incident) {
        await session.refetch();
        setBusy(false);
        return;
      }
      await (invitation
        ? navigate({ to: "/invitations/$id", params: { id: invitation }, replace: true })
        : navigate({ to: "/", replace: true }));
    } catch {
      setFailure(authErrorMessage(null, "sign-in"));
      setBusy(false);
    } finally {
      sending.current = false;
    }
  };

  return (
    <AuthPage
      title={m.auth_sign_in_title()}
      description={window.location.host}
      footer={
        // A closed instance offers sign-up only from an invitation's link (RFC 0002 "Sign-up modes").
        invitation || signUpMode === "open" || signUpMode === "invite" ? (
          <>
            {m.auth_no_account()}{" "}
            <Link
              to="/sign-up"
              search={invitation ? { invitation } : {}}
              className="inline-flex min-h-11 items-center rounded-md font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring"
            >
              {m.auth_to_sign_up()}
            </Link>
          </>
        ) : signUpMode === "closed" ? (
          m.auth_error_sign_up_closed()
        ) : undefined
      }
    >
      <form
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-3 [&_input]:min-h-11 [&_input]:rounded-xl"
        aria-busy={busy}
      >
        <Field
          ref={refs.email}
          label={m.auth_email_label()}
          type="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          value={values.email}
          onChange={(event) => set("email")(event.target.value)}
          error={errors.email}
        />
        <Field
          ref={refs.password}
          label={m.auth_password_label()}
          type={visible ? "text" : "password"}
          autoCapitalize="none"
          spellCheck={false}
          trailing={
            <button
              type="button"
              aria-label={m.mobile_session({ part: visible ? "hide_password" : "show_password" })}
              className="absolute inset-y-0 right-0 grid size-11 place-items-center rounded-xl text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setVisible((show) => !show)}
            >
              {visible ? <EyeOffIcon aria-hidden size={20} /> : <EyeIcon aria-hidden size={20} />}
            </button>
          }
          autoComplete="current-password"
          value={values.password}
          onChange={(event) => set("password")(event.target.value)}
          error={errors.password}
        />
        {failure ? <FormError>{failure}</FormError> : null}
        <Button
          type="submit"
          disabled={busy}
          focusableWhenDisabled
          className="mt-1 min-h-12 w-full rounded-xl text-base"
        >
          {busy ? (
            <>
              <LoaderCircleIcon aria-hidden className="animate-spin motion-reduce:animate-none" />
              {m.auth_signing_in()}
            </>
          ) : (
            m.auth_sign_in_submit()
          )}
        </Button>
        <Link
          to="/forgot-password"
          search={invitation ? { invitation } : {}}
          className="inline-flex min-h-11 items-center self-center rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring"
        >
          {m.reset_page({ part: "forgot_link", email: "" })}
        </Link>
      </form>
    </AuthPage>
  );
}

function ResumeIncident({ target }: { target: IncidentReturn }) {
  const navigate = useNavigate();
  const [list, setList] = useState<Membership[] | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    // Even a renewed session for the same user needs a fresh membership check.
    void loadWorkspaces().then((result) => {
      if (current) setList(result ?? null);
    });
    return () => {
      current = false;
    };
  }, [attempt]);

  const { number, why, workspaceId } = target;
  const open = (id: string) => {
    pickWorkspace(id);
    void navigate({
      to: "/incidents/$number",
      params: { number: String(number) },
      search: why ? { why } : {},
      replace: true,
    });
  };
  const choices = list && incidentChoices(target, list);
  // A bookmark without a workspace may predate a membership change, even with one choice.
  const only = workspaceId && choices?.length === 1 ? choices[0]?.id : undefined;
  useEffect(() => {
    if (only) open(only);
  }, [only, number, why, workspaceId]);
  if (list === null)
    return (
      <AuthPage title={m.auth_error_network()}>
        <Button
          onClick={() => {
            setList(undefined);
            setAttempt((value) => value + 1);
          }}
        >
          {m.stack_check_again()}
        </Button>
      </AuthPage>
    );
  if (!choices || only) return <AuthPage title={m.session_loading()} />;
  if (!choices.length) return <Navigate to="/" replace />;
  return (
    <AuthPage title={m.auth_incident_workspace({ number })} focusTitle>
      {choices.map((one) => (
        <Button
          key={one.id}
          variant="outline"
          className="h-auto min-h-11 whitespace-normal [overflow-wrap:anywhere]"
          onClick={() => open(one.id)}
        >
          {choices.some((other) => other.id !== one.id && other.name === one.name)
            ? `${one.name} (${one.id})`
            : one.name}
        </Button>
      ))}
    </AuthPage>
  );
}
