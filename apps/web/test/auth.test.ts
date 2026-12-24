import { setLocale } from "@freecorps/brigade-i18n";
import { WORKSPACE_NAME_MAX } from "@freecorps/brigade-schema";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  authErrorMessage,
  checkSignIn,
  checkSignUp,
  checkWorkspaceName,
  createWorkspace,
  loadSignUpMode,
  makeAuthClient,
  NAME_MAX,
  openWorkspace,
  PASSWORD_MAX,
  PASSWORD_MIN,
  resetSignUpMode,
  saveLocale,
  signOutDashboard,
  signUpErrorMessage,
  switchWorkspace,
} from "../src/lib/auth";
import { pageTitle } from "../src/lib/page-title";
import {
  activeOf,
  currentWorkspaces,
  loadMembers,
  loadWorkspaces,
  ownWorkspaces,
  parseMemberships,
  pickedWorkspace,
  pickWorkspace,
  resetWorkspaces,
  WORKSPACE_KEY,
} from "../src/lib/workspaces";
import { memoryStorage, throwingStorage } from "./storage";

beforeEach(() => {
  void setLocale("en");
});

const valid = {
  name: "Ana Souza",
  email: "ana@example.com",
  password: "correct horse battery staple",
  workspace: "Platform team",
};

describe("sign-up and sign-in checks", () => {
  test("a complete form passes", () => {
    expect(checkSignUp(valid)).toEqual({});
    expect(checkSignIn(valid)).toEqual({});
  });

  test("every empty field is reported at once", () => {
    expect(checkSignUp({ name: " ", email: "", password: "", workspace: "  " })).toEqual({
      name: "Fill in this field.",
      email: "Fill in this field.",
      password: "Fill in this field.",
      workspace: "Fill in this field.",
    });
  });

  test("names follow the API's rule: joiners between letters, never bidi controls", () => {
    const cp = (...points: number[]) => String.fromCodePoint(...points);
    expect(checkSignUp({ ...valid, name: `نسرین${cp(0x200c)}دخت` }).name).toBeUndefined();
    for (const name of [`Ana${cp(0x202e)}`, `${cp(0x200d)}Ana`]) {
      expect(checkSignUp({ ...valid, name }).name, JSON.stringify(name)).toBe(
        "Remove invisible, control or bidi characters from the name.",
      );
    }
    expect(authErrorMessage({ status: 400, code: "INVALID_NAME" }, "sign-up")).toBe(
      "Remove invisible, control or bidi characters from the name.",
    );
  });

  test("emails need an @ and a dot after it; passwords need the minimum length", () => {
    for (const email of ["ana", "ana@example", "ana @example.com", "@example.com"]) {
      expect(checkSignUp({ ...valid, email }).email, email).toBe(
        "Enter an email address like name@example.com.",
      );
    }
    expect(checkSignUp({ ...valid, password: "x".repeat(PASSWORD_MIN - 1) }).password).toBe(
      "Use at least 8 characters.",
    );
    // Sign-in does not judge the password's length: old accounts may predate a policy.
    expect(checkSignIn({ email: valid.email, password: "short" })).toEqual({});
  });

  test("the workspace name follows the shard's own validator", () => {
    expect(checkWorkspaceName("  Platform team  ")).toEqual({ ok: true, name: "Platform team" });
    // Only invisible characters: a zero-width space and a right-to-left override.
    const invisible = String.fromCodePoint(0x200b, 0x202e);
    expect(checkWorkspaceName(invisible)).toEqual({
      ok: false,
      error: "A name needs visible text: invisible characters alone don't count.",
    });
    expect(checkWorkspaceName("x".repeat(WORKSPACE_NAME_MAX)).ok).toBe(true);
  });

  test("too-long names and passwords get their own error (the inputs do not cut them short)", () => {
    const long = checkSignUp({
      ...valid,
      name: "N".repeat(NAME_MAX + 1),
      password: "p".repeat(PASSWORD_MAX + 1),
      workspace: "W".repeat(WORKSPACE_NAME_MAX + 1),
    });
    expect(long).toEqual({
      name: "Use at most 80 characters.",
      password: "Use at most 128 characters.",
      workspace: "Use at most 80 characters.",
    });
    // Surrounding spaces do not count, as the server trims them.
    expect(checkSignUp({ ...valid, name: ` ${"N".repeat(NAME_MAX)} ` }).name).toBeUndefined();
    expect(checkWorkspaceName(` ${"W".repeat(WORKSPACE_NAME_MAX)}  `).ok).toBe(true);
  });

  test("messages follow the locale", async () => {
    await setLocale("pt-BR");
    expect(checkSignIn({ email: "", password: "" }).email).toBe("Preencha este campo.");
    expect(checkSignUp({ ...valid, name: "N".repeat(NAME_MAX + 1) }).name).toBe(
      "Use no máximo 80 caracteres.",
    );
  });
});

describe("page titles", () => {
  test("name the screen, then the app, in the current locale", async () => {
    expect(pageTitle("Sign in")).toBe("Sign in · Brigade");
    expect(pageTitle()).toBe("Brigade");
    await setLocale("pt-BR");
    expect(pageTitle("Entrar")).toBe("Entrar · Brigade");
  });
});

describe("server failures", () => {
  test.each([
    [
      { status: 401, code: "INVALID_EMAIL_OR_PASSWORD" },
      "sign-in",
      "Check your email and password or reset your password.",
    ],
    [
      { status: 422, code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" },
      "sign-up",
      "An account with this email already exists. Sign in instead.",
    ],
    [{ status: 429 }, "sign-in", "Too many attempts. Wait a minute and try again."],
    [{ status: 429, retryAfter: "24" }, "sign-in", "Try signing in again in 24 s."],
    [
      { status: 503, retryAfter: "invalid" },
      "sign-in",
      "Sign-in is temporarily unavailable. Try again in a few minutes.",
    ],
    [null, "sign-up", "Could not reach Brigade. Check your connection and try again."],
    [{ status: 500 }, "sign-in", "Something went wrong. Try again."],
    [
      { status: 403, code: "SIGN_UP_CLOSED" },
      "sign-up",
      "Sign-up is closed on this instance — ask an owner for an invitation.",
    ],
  ] as const)("%o during %s", (error, during, message) => {
    expect(authErrorMessage(error, during)).toBe(message);
  });

  test("the closed sign-up in Portuguese", async () => {
    await setLocale("pt-BR");
    expect(authErrorMessage({ status: 403, code: "SIGN_UP_CLOSED" }, "sign-up")).toBe(
      "O cadastro está fechado nesta instância — peça um convite a um proprietário.",
    );
  });
});

describe("a sign-up answering an invitation", () => {
  test("a refused address is told to use the invited one, or to have a lapsed invitation sent again", async () => {
    const closed = { status: 403, code: "SIGN_UP_CLOSED" };
    expect(signUpErrorMessage(closed, true)).toBe(
      "This address has no open invitation. Sign up with the address the invitation was sent to, or ask an owner to send it again if it ran out.",
    );
    expect(signUpErrorMessage(closed, false)).toBe(authErrorMessage(closed, "sign-up"));
    expect(signUpErrorMessage({ status: 429 }, true)).toBe(
      "Too many attempts. Wait a minute and try again.",
    );
    await setLocale("pt-BR");
    expect(signUpErrorMessage(closed, true)).toBe(
      "Este endereço não tem um convite em aberto. Crie a conta com o endereço para o qual o convite foi enviado ou, se ele expirou, peça a um proprietário para enviá-lo de novo.",
    );
  });
});

describe("the sign-up mode", () => {
  beforeEach(() => resetSignUpMode());

  test.each([
    [{ signUp: "open" }, "open"],
    [{ signUp: "invite" }, "invite"],
    [{ signUp: "closed" }, "closed"],
    [{ signUp: "wide open" }, "closed"],
    [{}, "closed"],
  ] as const)("%o reads as %s", async (body, mode) => {
    const fetcher = vi.fn(() => Promise.resolve(Response.json(body)));
    await expect(loadSignUpMode(fetcher as unknown as typeof fetch)).resolves.toBe(mode);
    expect(fetcher).toHaveBeenCalledWith("/api/config", expect.anything());
  });

  test("asked once per page load; a failure reads as closed and is asked again", async () => {
    const failing = vi.fn(() => Promise.reject(new Error("offline")));
    await expect(loadSignUpMode(failing as unknown as typeof fetch)).resolves.toBe("closed");
    const answering = vi.fn(() => Promise.resolve(Response.json({ signUp: "open" })));
    await expect(loadSignUpMode(answering as unknown as typeof fetch)).resolves.toBe("open");
    await expect(loadSignUpMode(answering as unknown as typeof fetch)).resolves.toBe("open");
    expect(answering).toHaveBeenCalledTimes(1);
  });
});

describe("createWorkspace", () => {
  const answer = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status });

  test("posts the name and returns the workspace", async () => {
    let sent: { url: string; init?: RequestInit } | undefined;
    const fetcher = (async (url: string, init?: RequestInit) => {
      sent = { url, init };
      return new Response(JSON.stringify({ id: "ws_1", name: "Platform team" }), { status: 201 });
    }) as typeof fetch;
    expect(await createWorkspace("Platform team", fetcher)).toEqual({
      ok: true,
      workspace: { id: "ws_1", name: "Platform team" },
    });
    expect(sent?.url).toBe("/api/workspaces");
    expect(sent?.init?.method).toBe("POST");
    expect(JSON.parse(sent?.init?.body as string)).toEqual({ name: "Platform team" });
  });

  test("a refusal, a malformed answer and a network failure are failures", async () => {
    expect(await createWorkspace("x", answer(401, {}) as typeof fetch)).toEqual({
      ok: false,
      status: 401,
    });
    expect(await createWorkspace("x", answer(201, { id: 1 }) as typeof fetch)).toEqual({
      ok: false,
      status: 502,
    });
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    expect(await createWorkspace("x", offline)).toEqual({ ok: false, status: 0 });
  });

  test("the API's error code comes back, so the limit is told apart from other refusals", async () => {
    expect(
      await createWorkspace("x", answer(403, { error: "workspace_limit" }) as typeof fetch),
    ).toEqual({ ok: false, status: 403, error: "workspace_limit" });
    expect(
      await createWorkspace("x", answer(403, { error: "forbidden_origin" }) as typeof fetch),
    ).toEqual({ ok: false, status: 403, error: "forbidden_origin" });
  });
});

describe("opening a new workspace", () => {
  test("picks it and loads the member's workspaces again; a list that does not load falls back to a page load", async () => {
    let reloaded = false;
    await openWorkspace(
      "ws_1",
      async () => [{ id: "ws_1", name: "Acme", role: "owner" }],
      () => {
        reloaded = true;
      },
    );
    expect(reloaded).toBe(false);
    expect(pickedWorkspace()).toBe("ws_1");
    await openWorkspace(
      "ws_2",
      async () => undefined,
      () => {
        reloaded = true;
      },
    );
    expect(reloaded).toBe(true);
    // Kept for that page load (in the browser's storage, `pickWorkspace`).
    expect(pickedWorkspace()).toBe("ws_2");
  });
});

describe("signing out", () => {
  test("a session ended or already gone is signed out; a 503 or no answer keeps the session", async () => {
    const answers = [
      async () => Response.json({ success: true }),
      async () => Response.json({ message: "Unauthorized" }, { status: 401 }),
    ];
    for (const answer of answers) {
      expect(await signOutDashboard(makeAuthClient(answer as typeof fetch))).toBe(true);
    }
    for (const fail of [
      async () =>
        Response.json(
          { code: "SIGN_OUT_FAILED", message: "Signing out failed; try again" },
          { status: 503 },
        ),
      async () => {
        throw new TypeError("Failed to fetch");
      },
    ]) {
      expect(await signOutDashboard(makeAuthClient(fail as typeof fetch))).toBe(false);
    }
  });
});

describe("switching workspaces", () => {
  test("kept in this browser: the next page load opens the chosen one", async () => {
    expect(await switchWorkspace("ws_3")).toBe(true);
    expect(pickedWorkspace()).toBe("ws_3");
    const storage = memoryStorage();
    pickWorkspace("ws_4", storage);
    expect(storage.data.get(WORKSPACE_KEY)).toBe("ws_4");
    // Blocked storage keeps the pick in the tab all the same.
    pickWorkspace("ws_5", throwingStorage);
    expect(pickedWorkspace()).toBe("ws_5");
  });
});

describe("the workspace shown", () => {
  const list = [
    { id: "ws_1", name: "Acme", role: "owner" as const },
    { id: "ws_2", name: "Ops", role: "viewer" as const },
  ];
  test("the pick while it is a membership, else the oldest; none without any", () => {
    expect(activeOf(list, "ws_2")?.id).toBe("ws_2");
    expect(activeOf(list, "ws_gone")?.id).toBe("ws_1");
    expect(activeOf(list, null)?.id).toBe("ws_1");
    expect(activeOf([], "ws_1")).toBeUndefined();
    expect(activeOf(undefined, "ws_1")).toBeUndefined();
  });

  test("the API's list as kept: malformed entries left out, an unknown role reads as a viewer", () => {
    expect(
      parseMemberships({
        workspaces: [
          { id: "ws_1", name: "Acme", role: "owner" },
          { id: "ws_2", name: "Ops", role: "superuser" },
          { id: 3, name: "Bad" },
          null,
        ],
      }),
    ).toEqual([
      { id: "ws_1", name: "Acme", role: "owner" },
      { id: "ws_2", name: "Ops", role: "viewer" },
    ]);
    expect(parseMemberships(null)).toEqual([]);
  });

  test("loads from GET /api/workspaces; an error answer keeps the list it had", async () => {
    const paths: string[] = [];
    const ok = (async (input: string) => {
      paths.push(input);
      return Response.json({ workspaces: list });
    }) as typeof fetch;
    expect(await loadWorkspaces(ok)).toEqual(list);
    expect(paths).toEqual(["/api/workspaces"]);
    expect(
      await loadWorkspaces((async () => new Response(null, { status: 503 })) as typeof fetch),
    ).toBeUndefined();
  });

  test("loads at once: only the latest one's answer is kept", async () => {
    const answers: ((response: Response) => void)[] = [];
    const slow = (() =>
      new Promise<Response>((resolve) => answers.push(resolve))) as unknown as typeof fetch;
    const first = loadWorkspaces(slow);
    const second = loadWorkspaces(slow);
    answers[1]!(Response.json({ workspaces: [list[1]] }));
    await second;
    answers[0]!(Response.json({ workspaces: [list[0]] }));
    await first;
    expect(currentWorkspaces().list).toEqual([list[1]]);
  });

  test("another account in this tab never sees the list before, nor a load still on its way for it", async () => {
    const answers: ((response: Response) => void)[] = [];
    const slow = (() =>
      new Promise<Response>((resolve) => answers.push(resolve))) as unknown as typeof fetch;
    resetWorkspaces();
    ownWorkspaces("usr_ana", slow);
    answers[0]!(Response.json({ workspaces: [list[0]] }));
    await vi.waitFor(() =>
      expect(currentWorkspaces()).toEqual({ owner: "usr_ana", list: [list[0]] }),
    );
    ownWorkspaces("usr_ana", slow);
    // The same account: kept, no new load.
    expect(answers).toHaveLength(1);
    ownWorkspaces("usr_bia", slow);
    expect(currentWorkspaces()).toEqual({ owner: "usr_bia", list: undefined });
    // Bia's own load, then a late answer for a load started before: only Bia's stays.
    answers[1]!(Response.json({ workspaces: [list[1]] }));
    await vi.waitFor(() => expect(currentWorkspaces().list).toEqual([list[1]]));
  });

  test("a list loaded before anyone owned it (after a sign-up) is the signed-in account's: kept, not loaded again", async () => {
    resetWorkspaces();
    let loads = 0;
    const once = (async () => {
      loads++;
      return Response.json({ workspaces: list });
    }) as typeof fetch;
    await loadWorkspaces(once);
    ownWorkspaces("usr_new", once);
    expect(currentWorkspaces()).toEqual({ owner: "usr_new", list });
    expect(loads).toBe(1);
    // A load still on its way when the account is known stands too.
    resetWorkspaces();
    let answer: ((response: Response) => void) | undefined;
    const slow = (() =>
      new Promise<Response>((resolve) => (answer = resolve))) as unknown as typeof fetch;
    const loading = loadWorkspaces(slow);
    ownWorkspaces("usr_new", slow);
    answer!(Response.json({ workspaces: [list[1]] }));
    await loading;
    expect(currentWorkspaces()).toEqual({ owner: "usr_new", list: [list[1]] });
  });

  test("members from GET /api/workspaces/:id/members; a 403 says the caller left", async () => {
    const members = await loadMembers("ws_1", (async () =>
      Response.json({
        members: [
          { userId: "usr_1", role: "owner", user: { name: " Ana ", email: "ana@example.com" } },
        ],
      })) as typeof fetch);
    expect(members).toEqual({
      ok: true,
      members: [{ userId: "usr_1", name: "Ana", email: "ana@example.com", role: "owner" }],
    });
    expect(
      await loadMembers("ws_1", (async () => new Response(null, { status: 403 })) as typeof fetch),
    ).toEqual({
      ok: false,
      left: true,
    });
    expect(
      await loadMembers("ws_1", (async () => {
        throw new TypeError("Failed to fetch");
      }) as typeof fetch),
    ).toEqual({ ok: false, left: false });
  });
});

describe("after a sign-up, a sign-in refused", () => {
  test("says the address may have an account, whose owner was emailed", () => {
    const message = authErrorMessage(
      { status: 401, code: "INVALID_EMAIL_OR_PASSWORD" },
      "after-sign-up",
    );
    expect(message).toContain("we've emailed its owner");
    expect(authErrorMessage({ status: 429 }, "after-sign-up")).toBe(
      authErrorMessage({ status: 429 }, "sign-in"),
    );
  });

  test("an unverified address on a server that requires verification is said as that, not as a taken address", async () => {
    const message = authErrorMessage({ status: 401, code: "EMAIL_NOT_VERIFIED" }, "after-sign-up");
    expect(message).toBe(authErrorMessage({ status: 403, code: "EMAIL_NOT_VERIFIED" }, "sign-in"));
    expect(message).not.toContain("we've emailed its owner");
    // A server that requires it sends no new link at sign-in (Q21): the way back without the link is a reset.
    expect(message).toContain("Reset your password");
    await setLocale("pt-BR");
    expect(authErrorMessage({ status: 403, code: "EMAIL_NOT_VERIFIED" }, "sign-in")).toContain(
      "Redefina sua senha",
    );
  });
});

describe("the language emails are written in", () => {
  test("a language switch stores it on the user; a failure is only reported", async () => {
    const requests: { path: string; body: unknown }[] = [];
    const client = makeAuthClient(async (input, init) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      requests.push({ path: new URL(request.url).pathname, body: await request.json() });
      return Response.json({ status: true });
    });
    expect(await saveLocale("pt-BR", client)).toBe(true);
    expect(requests).toEqual([{ path: "/api/auth/update-user", body: { locale: "pt-BR" } }]);
    const down = makeAuthClient((async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch);
    expect(await saveLocale("en", down)).toBe(false);
    const refused = makeAuthClient(async () => Response.json({ code: "x" }, { status: 401 }));
    expect(await saveLocale("en", refused)).toBe(false);
  });

  test("quick switches are stored in the order picked: the last pick wins, one overtaken is skipped", async () => {
    const stored: unknown[] = [];
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    const client = makeAuthClient(async (input, init) => {
      const request = input instanceof Request ? input : new Request(String(input), init);
      const { locale } = (await request.json()) as { locale: string };
      if (stored.length === 0) await slow;
      stored.push(locale);
      return Response.json({ status: true });
    });
    const first = saveLocale("pt-BR", client);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = saveLocale("en", client);
    const third = saveLocale("pt-BR", client);
    release();
    await Promise.all([first, second, third]);
    // The first was already sent; "en" was overtaken by the third pick before its turn.
    expect(stored).toEqual(["pt-BR", "pt-BR"]);
  });
});
