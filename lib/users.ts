export type UserId = "blue" | "pink" | "green" | "yellow";

export interface AppUser {
  id: UserId;
  name: string;
  badgeClass: string;
  textClass: string;
  bgClass: string;
  ringClass: string;
  dotClass: string;
  hexColor: string;
}

export const APP_USERS: AppUser[] = [
  {
    id: "blue",
    name: "Lucas",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
    textClass: "text-blue-700",
    bgClass: "bg-blue-500",
    ringClass: "focus:ring-blue-500 border-blue-300",
    dotClass: "bg-blue-500",
    hexColor: "#3b82f6",
  },
  {
    id: "pink",
    name: "Victoria",
    badgeClass: "bg-pink-50 text-pink-700 border-pink-200",
    textClass: "text-pink-700",
    bgClass: "bg-pink-500",
    ringClass: "focus:ring-pink-500 border-pink-300",
    dotClass: "bg-pink-500",
    hexColor: "#ec4899",
  },
  {
    id: "green",
    name: "Marcos",
    badgeClass: "bg-green-50 text-green-700 border-green-200",
    textClass: "text-green-700",
    bgClass: "bg-green-500",
    ringClass: "focus:ring-green-500 border-green-300",
    dotClass: "bg-green-500",
    hexColor: "#22c55e",
  },
  {
    id: "yellow",
    name: "Luciene",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
    textClass: "text-amber-700",
    bgClass: "bg-amber-500",
    ringClass: "focus:ring-amber-500 border-amber-300",
    dotClass: "bg-amber-500",
    hexColor: "#f59e0b",
  },
];
