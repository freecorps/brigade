import { m } from "@freecorps/brigade-i18n";
import {
  authErrorMessage,
  checkSignIn,
  PASSWORD_MAX,
  type FieldErrors,
  type SignInField,
} from "@freecorps/brigade-i18n/auth";
import { router, Stack } from "expo-router";
import { useRef, useState } from "react";
import { AccessibilityInfo, Linking } from "react-native";
import { NativeForm } from "@/components/native-form";
import { NewWorkspaceForm } from "@/components/new-workspace";
import { say as sayInstances, useInstanceList, useRelays } from "@/components/instances";
import { openInstance, useSessionView } from "@/components/session";
import { useActiveInstance } from "@/hooks/use-instance";
import { hostOf } from "@/lib/instance-address";
import { DEFAULT_INSTANCE } from "@/lib/instances";
import { instancePaging } from "@/lib/switcher";
import { useSignUpMode } from "@/lib/sign-up-mode";

/**
 * Everything before a member is ready: the sign-in form, or why there is none yet (loading, no server, offline,
 * an account without a workspace, which can create one here). "Create an account" opens the sign-up screen.
 */
export function SignIn() {
  const view = useSessionView();
  // Every view says what the screen is for, so a title set by one never sticks to the next.
  const title =
    view.kind === "no-workspace"
      ? m.account_flow({ part: "new_title", name: "" })
      : m.auth_sign_in_title();
  return (
    <>
      <Stack.Screen options={{ title }} />
      <SignInView view={view} />
    </>
  );
}

function SignInView({ view }: { view: ReturnType<typeof useSessionView> }) {
  const list = useInstanceList();
  const instance = useActiveInstance();
  const [switching, setSwitching] = useState(false);
  const scan = {
    label: sayInstances("scan"),
    note: sayInstances("scan_hint"),
    onPress: () => {
      setSwitching(false);
      router.push("/scan");
    },
  };
  const address = {
    label: sayInstances("enter_address"),
    onPress: () => {
      setSwitching(false);
      router.push("/add-instance");
    },
  };
  const switchServer = { label: sayInstances("switch_server"), onPress: () => setSwitching(true) };
  const host = instance ? hostOf(instance.instance.origin) : "";
  if (switching) {
    return (
      <NativeForm
        brand={switchServer.label}
        fields={[]}
        links={[
          ...list.instances.map((one) => ({
            label: hostOf(one.origin),
            note: one.id === list.active ? sayInstances("current_server") : undefined,
            onPress: async () => {
              if (one.id !== list.active) await openInstance(one.id);
              setSwitching(false);
            },
          })),
          address,
          scan,
          { label: m.mobile_session({ part: "cancel" }), onPress: () => setSwitching(false) },
        ]}
      />
    );
  }
  if (view.kind === "no-workspace") {
    return (
      <NewWorkspaceForm
        key={list.active}
        brand={m.account_flow({ part: "new_title", name: "" })}
        intro={[
          host,
          m.account_flow({ part: "no_workspace", name: "" }),
          sayInstances("invite_hint"),
        ].join("\n\n")}
        links={[
          switchServer,
          { label: m.sign_out(), destructive: true, onPress: () => void view.signOut() },
        ]}
      />
    );
  }
  if (view.kind === "signed-out") {
    // Each server gets fresh native input state as well as a new submission handler.
    return <SignInForm key={instance?.instance.origin} switchServer={switchServer} />;
  }
  const offline = view.kind === "unavailable";
  return (
    <NativeForm
      brand={m.auth_sign_in_title()}
      intro={
        view.kind === "no-server"
          ? m.mobile_session({ part: "no_server" })
          : offline
            ? [host, m.auth_error_network()].join("\n")
            : m.session_loading()
      }
      fields={[]}
      links={
        offline
          ? [{ label: m.stack_check_again(), onPress: view.retry }, switchServer, scan]
          : view.kind === "no-server"
            ? [address, scan]
            : []
      }
    />
  );
}

function SignInForm({ switchServer }: { switchServer: { label: string; onPress: () => void } }) {
  const instance = useActiveInstance();
  const forgotPassword = instance?.server.forgotPassword;
  const signUpMode = useSignUpMode();
  const list = useInstanceList();
  const relays = useRelays(list);
  const host = instance ? hostOf(instance.instance.origin) : "";
  // Named in full before anyone types a password, so an address from a stranger is seen for what it is.
  const where = instance ? sayInstances("signing_in_to", host) : "";
  const relay = instance ? relays[instance.instance.id] : undefined;
  const noRelay =
    relay !== undefined &&
    instance !== undefined &&
    instancePaging(relay, instance.instance.id === DEFAULT_INSTANCE) === "no-relay";
  const [values, setValues] = useState<Record<SignInField, string>>({ email: "", password: "" });
  const [errors, setErrors] = useState<FieldErrors<SignInField>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const emailInput = useRef<{ focus: () => void } | null>(null);
  const passwordInput = useRef<{ focus: () => void } | null>(null);

  const change = (field: SignInField) => (text: string) => {
    setValues((current) => ({ ...current, [field]: text }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setFailure(null);
  };

  // State lags a render behind, so two quick taps would both pass a `busy` check.
  const sending = useRef(false);
  const submit = async () => {
    if (sending.current) return;
    const found = checkSignIn(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      // To the first field to fix: TalkBack reads its label and error; VoiceOver hears the error once.
      const first = found.email ?? found.password;
      requestAnimationFrame(() => {
        (found.email ? emailInput : passwordInput).current?.focus();
        if (process.env.EXPO_OS === "ios" && first)
          AccessibilityInfo.announceForAccessibility(first);
      });
      return;
    }
    sending.current = true;
    setBusy(true);
    setFailure(null);
    let error: Parameters<typeof authErrorMessage>[0] = null;
    let retryAfter: string | null = null;
    try {
      if (!instance) throw new Error("No server");
      ({ error } = await instance.authClient.signIn.email({
        email: values.email.trim(),
        password: values.password,
        fetchOptions: {
          onError: ({ response }) => {
            retryAfter =
              response.headers.get("Retry-After") ?? response.headers.get("X-Retry-After");
          },
        },
      }));
    } catch {
      error = { status: 0 };
    }
    // On success the session takes over and the app moves to the incidents; this screen goes away.
    if (!error) return;
    const message = authErrorMessage({ ...error, retryAfter }, "sign-in");
    setFailure(message);
    sending.current = false;
    setBusy(false);
    // The form's native text has no live region on either platform, so the screen reader says it once.
    AccessibilityInfo.announceForAccessibility(message);
  };

  return (
    <NativeForm
      brand={m.auth_sign_in_title()}
      intro={where}
      introAction={busy ? undefined : switchServer}
      notice={noRelay ? sayInstances("no_relay") : undefined}
      linksFooter={
        signUpMode === "closed"
          ? [m.auth_error_sign_up_closed(), sayInstances("invite_hint")].join(" ")
          : undefined
      }
      fields={[
        {
          key: "email",
          inputRef: (input) => {
            emailInput.current = input;
          },
          label: m.auth_email_label(),
          error: errors.email,
          autoComplete: "email",
          keyboardType: "email-address",
          autoCapitalize: "none",
          onChange: change("email"),
        },
        {
          key: "password",
          inputRef: (input) => {
            passwordInput.current = input;
          },
          visibility: {
            visible,
            label: m.mobile_session({ part: visible ? "hide_password" : "show_password" }),
            onPress: () => {
              setVisible((current) => !current);
              // SwiftUI swaps SecureField and TextField while retaining the native text state.
              if (process.env.EXPO_OS === "ios")
                requestAnimationFrame(() => passwordInput.current?.focus());
            },
          },
          label: m.auth_password_label(),
          error: errors.password,
          secure: true,
          autoComplete: "current-password",
          maxLength: PASSWORD_MAX,
          onChange: change("password"),
        },
      ]}
      problem={failure}
      submit={{
        label: busy ? m.auth_signing_in() : m.auth_sign_in_submit(),
        busy,
        onPress: () => void submit(),
      }}
      links={[
        ...(forgotPassword
          ? [
              {
                label: m.reset_page({ part: "forgot_link", email: "" }),
                note: sayInstances("browser"),
                onPress: () =>
                  void Linking.openURL(forgotPassword).catch(() => {
                    const message = sayInstances("browser_failed", host);
                    setFailure(message);
                    AccessibilityInfo.announceForAccessibility(message);
                  }),
              },
            ]
          : []),
        // The QR code stays one tap away from the password.
        {
          label: sayInstances("scan"),
          note: sayInstances("scan_hint"),
          onPress: () => router.push("/scan"),
        },
        ...(signUpMode === "open" || signUpMode === "invite"
          ? [
              {
                label: m.auth_to_sign_up(),
                note: m.auth_no_account(),
                onPress: () => router.push("/sign-up"),
              },
            ]
          : []),
      ]}
    />
  );
}
