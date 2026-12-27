import { useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { CountryFlag } from "@/components/ui/country-flag";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTranslation } from "@/hooks/useTranslation";
import { callingCode, changeCountry, editPhone, listCountries, phonePlaceholder, type CountryCode, type PhoneValue } from "@/lib/phone";
import { cn } from "@/lib/utils";

const plain = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const countDigits = (value: string) => value.replace(/\D/g, "").length;

interface Props {
  id?: string;
  value: PhoneValue;
  onChange: (value: PhoneValue) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  "data-testid"?: string;
}

export function PhoneInput({ id, value, onChange, disabled, autoFocus, "data-testid": testId }: Props) {
  const { t, language } = useTranslation();
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const caretDigits = useRef<number | null>(null);
  const { first, others } = useMemo(() => listCountries(language), [language]);

  // Formatting rewrites the text, which would throw the cursor to the end in the middle of a correction.
  useLayoutEffect(() => {
    const wanted = caretDigits.current;
    caretDigits.current = null;
    if (wanted === null || wanted >= countDigits(value.number)) return;
    let position = 0;
    for (let seen = 0; seen < wanted; position += 1) if (/\d/.test(value.number[position])) seen += 1;
    input.current?.setSelectionRange(position, position);
  }, [value]);

  function change(event: ChangeEvent<HTMLInputElement>) {
    let typed = event.target.value;
    const caret = event.target.selectionStart ?? typed.length;
    let before = countDigits(typed.slice(0, caret));
    // Backspace over a ")" or "-" removes the digit before it; otherwise the format would put it straight back.
    const erasing = (event.nativeEvent as InputEvent).inputType === "deleteContentBackward";
    if (erasing && before > 0 && countDigits(typed) === countDigits(value.number)) {
      const digits = typed.replace(/\D/g, "");
      before -= 1;
      typed = digits.slice(0, before) + digits.slice(before + 1);
    }
    caretDigits.current = before;
    onChange(editPhone(value, typed));
  }

  function choose(country: CountryCode) {
    setOpen(false);
    onChange(changeCountry(value, country));
  }

  const item = ({ code, name }: { code: CountryCode; name: string }) => (
    <CommandItem key={code} value={`${name} ${callingCode(code)} ${code}`} onSelect={() => choose(code)} data-testid={`country-${code}`}>
      <CountryFlag code={code} className="h-5 w-5 shrink-0" />
      <span className="truncate">{name}</span>
      <span className="ml-auto pl-3 tabular-nums text-muted-foreground">{callingCode(code)}</span>
      <Check className={cn("h-4 w-4 shrink-0", code !== value.country && "invisible")} aria-hidden />
    </CommandItem>
  );

  return (
    <div className="flex gap-2">
      <Popover open={open} onOpenChange={setOpen} modal>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className="h-10 min-h-0 shrink-0 rounded-md gap-1.5 px-2.5 font-normal"
            disabled={disabled}
            aria-label={`${t("Country")}: ${value.country} ${callingCode(value.country)}`}
            data-testid="button-phone-country"
          >
            <CountryFlag code={value.country} className="h-5 w-5" />
            <span className="tabular-nums">{callingCode(value.country)}</span>
            <ChevronDown className="h-4 w-4 opacity-50" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          collisionPadding={8}
          className="w-[min(20rem,calc(100vw-1rem))] p-0"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus();
          }}
        >
          <Command filter={(text, search) => (plain(text).includes(plain(search.trim())) ? 1 : 0)}>
            <CommandInput placeholder={t("Search country or code")} />
            <CommandList className="max-h-[min(18rem,calc(var(--radix-popover-content-available-height)-3rem))]">
              <CommandEmpty>{t("No country found.")}</CommandEmpty>
              <CommandGroup>{first.map(item)}</CommandGroup>
              <CommandSeparator />
              <CommandGroup>{others.map(item)}</CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <Input
        ref={input}
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        className="min-w-0 flex-1 tabular-nums"
        placeholder={phonePlaceholder(value.country)}
        value={value.number}
        onChange={change}
        disabled={disabled}
        autoFocus={autoFocus}
        data-testid={testId}
      />
    </div>
  );
}
