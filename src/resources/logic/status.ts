import STATUS from "@/resources/generated/status.json";

const _STATUS = STATUS as unknown as Record<string, [string, number, number]>;

for (const key in STATUS) {
  const element = STATUS[key as keyof typeof STATUS];
  _STATUS[key] = [element[0]!, Number.parseInt(element[1]!), Number.parseInt(element[2]!)];
}

export function completeIcon(icon: number): string {
  const foot = String(icon).padStart(6, "0");
  return `${foot.slice(0, 3)}000/${foot}`;
}

export function stackUrl(url: string, stack: number) {
  return stack > 1 && stack <= 16
    ? url.slice(0, 7) + String(Number.parseInt(url.slice(7), 10) + stack - 1).padStart(6, "0")
    : url;
}
// A: =B5&": ["""&C5&""", "&E5&"],"
export const statusData: Record<number, [string, number, number]> = _STATUS;
