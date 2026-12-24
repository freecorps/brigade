import { Text } from "@expo/ui";
import { getLocale, m } from "@freecorps/brigade-i18n";
import { useEffect, useRef, useState } from "react";
import { ListItem } from "@/components/list-item";
import { RowIcon } from "@/components/row-icon";
import { useInstance } from "@/hooks/use-instance";
import { useTheme } from "@/hooks/use-theme";
import { checkPage, pageTestRequest, type PageTestResult } from "@/lib/page-test";
import { phoneDeviceId } from "@/lib/phone";

const messages = {
  waiting: m.page_test_waiting,
  received: m.page_test_received,
  unknown: m.page_test_unknown,
  failed: m.page_test_failed,
  unavailable: m.page_test_unavailable,
};

/** Mounted only for a registered phone. Keyed by instance, member and workspace. */
export function PageTest({ workspaceId }: { workspaceId: string }) {
  const { instance, server, authClient } = useInstance();
  const colors = useTheme();
  const [result, setResult] = useState<PageTestResult | "waiting">();
  const pending = useRef(false);
  useEffect(
    () => () => {
      pending.current = false;
    },
    [],
  );
  const run = async () => {
    if (pending.current) return;
    pending.current = true;
    setResult("waiting");
    try {
      const id = await phoneDeviceId(server.auth);
      const cookie = await authClient.getCookie();
      if (!pending.current) return;
      if (!id || !cookie) {
        setResult("failed");
        return;
      }
      const post = pageTestRequest(instance.origin, cookie, workspaceId, id, getLocale());
      const outcome = await checkPage(post, () => pending.current);
      if (pending.current) setResult(outcome);
    } catch {
      if (pending.current) setResult("failed");
    } finally {
      pending.current = false;
    }
  };
  const color = result === "waiting" ? colors.mutedForeground : colors.primary;
  return (
    <ListItem
      onPress={result === "waiting" ? undefined : () => void run()}
      leading={
        <RowIcon
          plain
          glyph={{ ios: "bell", android: "notifications", web: "notifications" }}
          color={color}
        />
      }
      supportingText={result ? messages[result]() : undefined}
    >
      <Text textStyle={{ color }}>{m.page_test_send()}</Text>
    </ListItem>
  );
}
