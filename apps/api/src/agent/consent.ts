const APPROVE_PHRASES = new Set([
  "yes",
  "yes please",
  "confirm",
  "i confirm",
  "place this order",
  "place the order",
  "go ahead",
  "yes place it",
  "yes, place it",
]);

const DECLINE_PHRASES = new Set([
  "no",
  "nope",
  "don't",
  "do not",
  "stop",
  "decline",
  "not now",
  "cancel that",
]);

function normalize(message: string): string {
  return message
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/g, "")
    .replace(/\s+/g, " ");
}

export function isFreshApproval(message: string): boolean {
  const text = normalize(message);
  if (!text || text.length > 40) {
    return false;
  }
  if (
    /\b(but|change|wait|if|maybe|don't|do not|not|except|unless)\b/.test(text) &&
    !APPROVE_PHRASES.has(text)
  ) {
    return false;
  }
  return APPROVE_PHRASES.has(text);
}

export function isDecline(message: string): boolean {
  const text = normalize(message);
  if (!text || text.length > 40) {
    return false;
  }
  return DECLINE_PHRASES.has(text) || text === "no thanks" || text === "no thank you";
}

export function isCancelConfirmation(message: string): boolean {
  const text = normalize(message);
  return (
    text === "yes cancel" ||
    text === "yes, cancel" ||
    text === "confirm cancel" ||
    text === "cancel it"
  );
}
