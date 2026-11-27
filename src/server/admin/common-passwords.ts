// Common Password List, built into the server (Req 8.8).
// Every entry is lowercase and at least 10 characters, so each can meet the length rule.

const ENTRIES: readonly string[] = [
  // digit runs
  "1234567890", "0123456789", "1234567891", "12345678910", "123456789012", "1234567890123",
  "0987654321", "9876543210", "1111111111", "2222222222", "0000000000", "9999999999",
  "1212121212", "1122334455", "11223344556", "123123123123", "1231231230", "1234512345",
  "123456123456", "123456654321", "1472583690", "7894561230", "1357924680", "2468013579",
  "1029384756", "1234554321", "12345678900", "1234567899", "1234567898", "12345678901",
  "123456789123", "123456789a", "123456789q", "1234567890a", "1234567890q", "a123456789",
  "a1234567890", "q123456789", "abc123456789", "abc1234567", "abcd123456", "abcd1234567",
  // keyboard walks
  "1q2w3e4r5t", "1q2w3e4r5t6y", "1qaz2wsx3edc", "1qazxsw23edc", "q1w2e3r4t5", "q1w2e3r4t5y6",
  "qwertyuiop", "qwertyuiop1", "qwertyuiop123", "qwerty1234", "qwerty12345", "qwerty123456",
  "qwerty@123", "qwerty@1234", "qwe123qwe123", "qwertyuiopasdfghjkl", "asdfghjkl1",
  "asdfghjkl123", "asdfghjkl;", "zxcvbnm123", "zxcvbnmasd", "qazwsxedc123", "qazwsxedcrfv",
  "qweasdzxc123", "abcdefghij", "abcdefghijk", "abcdefg123", "abcabcabc1",
  // repeated characters
  "aaaaaaaaaa", "aaaaaaaaaaa", "bbbbbbbbbb", "qqqqqqqqqq", "zzzzzzzzzz",
  // password variants
  "password12", "password123", "password1234", "password12345", "password123456", "password1!",
  "password01", "password02", "password10", "password11", "password99", "passwordpassword",
  "p@ssw0rd12", "p@ssw0rd123", "p@ssw0rd1234", "passw0rd123", "passw0rd1234", "passw0rd12",
  "mypassword", "mypassword1", "mypassword12", "mypassword123", "yourpassword", "newpassword",
  "newpassword1", "testpassword", "test123456", "test1234567", "testtest12", "temppassword",
  "temporary123", "temporary1", "temp123456", "temp1234567",
  // administrative
  "admin12345", "admin123456", "admin1234567", "administrator", "administrator1",
  "administrator123", "adminadmin", "adminadmin1", "adminadmin123", "adminpassword",
  "adminpass12", "admin@12345", "admin@123456", "root123456", "rootroot12", "rootpassword",
  "superadmin", "superadmin1", "superuser1", "fleetadmin", "fleetadmin1", "fleetadmin123",
  "changeme123", "changeme1234", "changeme12345", "changemenow", "default1234", "default12345",
  "defaultpass", "guest123456", "guest1234567", "user123456", "user1234567", "username123",
  "login123456", "loginlogin1", "access12345", "accessgranted",
  // greetings and phrases
  "welcome123", "welcome1234", "welcome12345", "welcome123456", "welcome@123", "letmein123",
  "letmein1234", "letmein12345", "letmeinnow", "iloveyou12", "iloveyou123", "iloveyou1234",
  "secret12345", "secret123456", "mysecret123", "topsecret12", "trustno1234", "shadow1234",
  "shadow12345", "master12345", "master123456", "masterkey123", "killer12345", "hunter12345",
  "freedom123", "freedom1234", "whatever123", "whatever1234",
  // names, hobbies and brands
  "monkey1234", "monkey12345", "dragon1234", "dragon12345", "football123", "football1234",
  "baseball123", "basketball", "basketball1", "soccer1234", "cricket123", "cricket1234",
  "sunshine123", "sunshine1234", "princess123", "princess1234", "superman123", "batman12345",
  "spiderman1", "spiderman123", "starwars123", "pokemon123", "michael1234", "jennifer123",
  "jessica1234", "charlie1234", "thomas12345", "daniel12345", "matthew1234", "joshua12345",
  "andrew12345", "hannah12345", "ashley1234", "nicole12345", "internet123", "computer123",
  "computer1234", "computer12345", "google12345", "facebook123", "facebook1234", "samsung123",
  "samsung1234",
  // seasons
  "summer2023", "summer2024", "summer2025", "winter2023", "winter2024", "winter2025",
  "spring2024", "autumn2024", "january2024", "february2024",
  // local and product terms
  "trinidad123", "trinidad1234", "trinidad868", "trinidad@123", "tobago1234", "ghostlink1",
  "ghostlink12", "ghostlink123", "ghostlink1234", "ghostlink!1", "radiokiro1", "radiokiro12",
  "radiokiro123", "dispatch123", "dispatch1234", "quarry1234", "concrete123", "concrete1234",
  "truckdriver", "truckdriver1",
];

export const COMMON_PASSWORDS: ReadonlySet<string> = new Set(ENTRIES);

/** True when `p`, compared without case, is on the Common Password List (Req 8.8). */
export function isCommonPassword(p: string): boolean {
  return COMMON_PASSWORDS.has(p.toLowerCase());
}
