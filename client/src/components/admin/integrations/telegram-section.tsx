import { useState } from "react";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormField, SettingRow } from "@/components/ui/form-field";
import { IconAction } from "@/components/ui/icon-action";
import { Input } from "@/components/ui/input";
import { KeyField } from "@/components/ui/key-field";
import { Switch } from "@/components/ui/switch";
import { useEdits } from "@/hooks/use-edits";
import { useTranslation } from "@/hooks/useTranslation";
import type { AdminTelegramStatus } from "@shared/schema";
import { IntegrationSection } from "./integration-section";

const endpoint = "/api/admin/telegram";

export function TelegramSection() {
  const { t } = useTranslation();
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState("");
  useUnsavedChanges(Boolean(token || chatId));
  const { data } = useQuery<AdminTelegramStatus>({ queryKey: [endpoint] });
  const form = useEdits<AdminTelegramStatus>(data);
  const chatIds = form.value.chat_ids ?? [];
  const botToken = token.trim() ? { bot_token: token.trim() } : {};

  function addChat() {
    const next = chatId.trim();
    if (next && !chatIds.includes(next)) form.set("chat_ids", [...chatIds, next]);
    setChatId("");
  }

  return (
    <IntegrationSection id="telegram" title="Telegram" description="Send operational notifications to Telegram chats." endpoint={endpoint}
      saved={data} missing={chatIds.length === 0 && t("Enter at least one chat ID before testing the connection.")}
      testBody={{ ...botToken, chat_ids: chatIds.length ? chatIds : undefined }}
      body={{ ...botToken, chat_ids: chatIds, notify_on_new_signup: form.value.notify_on_new_signup ?? true }}
      onSaved={() => { setToken(""); form.reset(); }}>
      <div className="grid gap-x-4 gap-y-field md:grid-cols-2">
        <KeyField id="telegram-bot-token" label={t("Bot Token")} value={token} onChange={setToken} current={data?.bot_token_masked}
          hint={!data?.bot_token_masked && t("Create a bot with @BotFather and paste the token here.")} />
        <FormField label={t("Chat IDs")} htmlFor="telegram-chat-ids" hint={t("You can use private, group, or channel chat IDs.")}>
          <div className="flex gap-2">
            <Input id="telegram-chat-ids" value={chatId} placeholder={t("Enter one chat ID")} onChange={event => setChatId(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addChat(); } }} />
            <Button type="button" variant="outline" disabled={!chatId.trim()} onClick={addChat}>{t("Add")}</Button>
          </div>
          {chatIds.length > 0 && (
            <ul className="flex flex-wrap gap-2 pt-1">
              {chatIds.map(id => (
                <li key={id} className="flex max-w-full items-center gap-1 rounded-full border py-0.5 pl-3.5 pr-1 text-sm">
                  <span className="truncate">{id}</span>
                  <IconAction icon={X} label={`${t("Remove")} ${id}`} onClick={() => form.set("chat_ids", chatIds.filter(entry => entry !== id))} />
                </li>
              ))}
            </ul>
          )}
        </FormField>
      </div>
      <SettingRow label={t("Notify on new signup")} htmlFor="telegram-notify" hint={t("When enabled, each new user signup sends a Telegram alert.")}>
        <Switch id="telegram-notify" checked={form.value.notify_on_new_signup ?? true} onCheckedChange={next => form.set("notify_on_new_signup", next)} />
      </SettingRow>
    </IntegrationSection>
  );
}
