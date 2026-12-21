// The morning quote: one a day, from this list, never from the network.
export const quotes: [string, string][] = [
  ["Simplicity is prerequisite for reliability.", "Edsger Dijkstra"],
  ["Make it work, make it right, make it fast.", "Kent Beck"],
  ["Premature optimization is the root of all evil.", "Donald Knuth"],
  ["Programs must be written for people to read, and only incidentally for machines to execute.", "Harold Abelson"],
  ["The most effective debugging tool is still careful thought, coupled with judiciously placed print statements.", "Brian Kernighan"],
  ["Perfection is achieved not when there is nothing more to add, but when there is nothing left to take away.", "Antoine de Saint-Exupéry"],
  ["Well begun is half done.", "Aristotle"],
  ["Plans are worthless, but planning is everything.", "Dwight D. Eisenhower"],
  ["It always seems impossible until it's done.", "Nelson Mandela"],
  ["Do the simplest thing that could possibly work.", "Ward Cunningham"],
  ["Testing shows the presence, not the absence of bugs.", "Edsger Dijkstra"],
  ["Any fool can write code that a computer can understand. Good programmers write code that humans can understand.", "Martin Fowler"],
  ["Deleted code is debugged code.", "Jeff Sickel"],
  ["The best way to predict the future is to invent it.", "Alan Kay"],
  ["Talk is cheap. Show me the code.", "Linus Torvalds"],
  ["If it hurts, do it more often.", "Martin Fowler"],
  ["Nothing is so useless as doing efficiently that which should not be done at all.", "Peter Drucker"],
  ["The secret of getting ahead is getting started.", "Mark Twain"],
  ["Slow is smooth, and smooth is fast.", "a saying"],
  ["Measure twice, cut once.", "a saying"],
  ["Rest is not idleness.", "John Lubbock"],
  ["Small steps, taken every day, go a long way.", "a saying"],
];

/** The same quote all day, a different one the next. */
export function today(d = new Date()): [string, string] {
  const day = Math.floor((d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000);
  return quotes[day % quotes.length];
}
