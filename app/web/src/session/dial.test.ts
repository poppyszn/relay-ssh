import { expect, test } from "vitest";
import { dials, prompts, switches } from "./dial";

test.each([
  ["ssh web", "web"], ["ssh me@10.0.0.1", "10.0.0.1"], ["  /usr/bin/ssh web ", "web"], ["ssh -p 2222 web", "web"],
  ["ssh -p2222 -i ~/.ssh/key web", "web"], ["ssh -tAJ bastion web", "web"], ["ssh web -p 22", "web"], ["ssh -L 80:localhost:80 web", "web"],
  ["ssh web uptime", ""], ["ssh -N web", ""], ["ssh -fN web", ""], ["ssh -V", ""], ["ssh", ""], ["ssh web | cat", ""], ["ssh web && ls", ""],
  ["ssh-keygen -t ed25519", ""], ["sshuttle web", ""], ["echo ssh web", ""],
])("%s goes to %j", (command, host) => expect(dials(command)).toBe(host));

test.each([
  ["su", true], ["su -", true], ["su - deploy", true], ["su -l deploy", true], ["sudo su", true], ["sudo su - deploy", true], ["sudo -i", true],
  ["sudo -s", true], ["sudo -iu deploy", true], ["sudo -u deploy -i", true], ["sudo -u deploy bash", true], ["sudo -E bash -l", true], ["doas -s", true],
  ["bash", true], ["zsh -l", true], ["exec bash", true], ["/bin/bash", true],
  ["su -c ls", false], ["su deploy -c 'ls'", false], ["sudo ls", false], ["sudo -i ls", false], ["sudo -s ls", false], ["sudo", false], ["sudo -u deploy", false], ["sudo -v", false],
  ["bash build.sh", false], ["bash -c ls", false], ["su | cat", false], ["summary", false], ["sudo su -c ls", false],
])("%s opens another shell here: %s", (command, is) => expect(switches(command)).toBe(is));

test("a prompt is told from a question", () => {
  for (const p of ["me@web:~$ ", "root@web:/# ", "web% ", "❯"]) expect(prompts(p)).toBe(true);
  for (const p of ["me@web's password: ", "Enter passphrase for key '/k': ", "(yes/no/[fingerprint])? ", "Verification code: ", ""]) expect(prompts(p)).toBe(false);
});
