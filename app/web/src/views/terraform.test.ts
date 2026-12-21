import { describe, expect, test } from "vitest";
import { finish } from "./source";
import { looksLikeTerraform, parseTerraform, splitArrow, type TerraformOutputs, type TerraformPlan } from "./terraform";

const L = (s: string) => s.replace(/^\n/, "").replace(/\n$/, "").split("\n");

const PLAN = `
aws_s3_bucket.logs: Refreshing state... [id=prod-logs]
aws_instance.web: Refreshing state... [id=i-0123456789abcdef0]
aws_db_instance.legacy: Refreshing state... [id=legacy-db]

Terraform used the selected providers to generate the following execution plan.
Resource actions are indicated with the following symbols:
  + create
  ~ update in-place
  - destroy
-/+ destroy and then create replacement

Terraform will perform the following actions:

  # aws_s3_bucket.logs will be updated in-place
  ~ resource "aws_s3_bucket" "logs" {
        id     = "prod-logs"
      ~ tags   = {
            "Env"  = "prod"
          ~ "Team" = "core" -> "platform"
          + "Cost" = "infra"
        }
        # (8 unchanged attributes hidden)
    }

  # aws_instance.web must be replaced
-/+ resource "aws_instance" "web" {
      ~ ami           = "ami-1111" -> "ami-2222" # forces replacement
      ~ id            = "i-0123456789abcdef0" -> (known after apply)
        instance_type = "t3.micro"
      ~ root_block_device {
          ~ volume_type = "gp2" -> "gp3" # forces replacement
            volume_size = 20
        }
        # (12 unchanged attributes hidden)
    }

  # aws_cloudfront_distribution.cdn will be created
  + resource "aws_cloudfront_distribution" "cdn" {
      + arn         = (known after apply)
      + enabled     = true
      + price_class = "PriceClass_100"
      + secret_key  = (sensitive value)
    }

  # aws_db_instance.legacy will be destroyed
  # (because aws_db_instance.legacy is not in configuration)
  - resource "aws_db_instance" "legacy" {
      - identifier = "legacy-db" -> null
      - password   = (sensitive value) -> null
    }

Plan: 2 to add, 1 to change, 2 to destroy.

Changes to Outputs:
  + cdn_arn   = (known after apply)
  ~ bucket    = "prod-logs" -> "prod-logs-v2"
  - legacy_ip = "10.0.1.5" -> null
`;

const OUTPUTS = `
api_url = "https://api.example.com"
bucket_name = "prod-assets-123"
db_password = <sensitive>
port = 5432
subnets = tolist([
  "subnet-111",
  "subnet-222",
])
vpc_config = {
  "cidr" = "10.0.0.0/16"
  "id" = "vpc-12345"
}
`;

const APPLY_WITH_OUTPUTS = `
Terraform will perform the following actions:

  # aws_s3_bucket.assets will be created
  + resource "aws_s3_bucket" "assets" {
      + bucket = "prod-assets-123"
      + id     = (known after apply)
    }

Plan: 1 to add, 0 to change, 0 to destroy.

Do you want to perform these actions?
  Terraform will perform the following actions, described above.
  Only 'yes' will be accepted to approve.

  Enter a value: yes

aws_s3_bucket.assets: Creating...
aws_s3_bucket.assets: Creation complete after 2s [id=prod-assets-123]

Apply complete! Resources: 1 added, 0 changed, 0 destroyed.

Outputs:

bucket_name = "prod-assets-123"
secret_token = <sensitive>
`;

const DIAGNOSTIC_PLAN = `
Terraform will perform the following actions:

  # aws_instance.web will be created
  + resource "aws_instance" "web" {
      + ami = "ami-1234"
    }

Plan: 1 to add, 0 to change, 0 to destroy.

╷
│ Warning: Value for undeclared variable
│
│ The root module does not declare a variable named "foo".
╵
╷
│ Error: creating EC2 Instance: InsufficientInstanceCapacity
│
│   with aws_instance.web,
│   on main.tf line 12
╵
`;

describe("terraform parser", () => {
  test("parses plan, orders destroy and replace first, extracts forces replacement and changed attributes", () => {
    const res = finish(parseTerraform(L(PLAN), "terraform plan")) as TerraformPlan;
    expect(res?.kind).toBe("plan");
    expect(res.summary).toMatchObject({ add: 2, change: 1, destroy: 2, replace: 1 });
    expect(res.resources.map((r) => [r.action, r.address])).toEqual([
      ["destroy", "aws_db_instance.legacy"],
      ["replace", "aws_instance.web"],
      ["update", "aws_s3_bucket.logs"],
      ["create", "aws_cloudfront_distribution.cdn"],
    ]);

    const web = res.resources[1];
    expect(web.forces).toEqual(["ami", "root_block_device.volume_type"]);
    // Unchanged attributes (instance_type, volume_size) and hidden-count comments are omitted.
    const keys = web.changes.map((c) => c.key ?? c.value);
    expect(keys).toContain("ami");
    expect(keys).toContain("id");
    expect(keys).toContain("volume_type");
    expect(keys).not.toContain("instance_type");
    expect(keys).not.toContain("volume_size");
    const ami = web.changes.find((c) => c.key === "ami")!;
    expect([ami.before, ami.after, ami.forces]).toEqual(['"ami-1111"', '"ami-2222"', true]);

    const logs = res.resources[2];
    expect(logs.changes.map((c) => c.key ?? c.value)).not.toContain("id");
    expect(logs.changes.some((c) => c.key === '"Team"' && c.before === '"core"' && c.after === '"platform"')).toBe(true);
    expect(logs.changes.some((c) => c.key === '"Env"')).toBe(false);

    expect(res.outputs.map((o) => [o.op, o.name, o.before, o.after])).toEqual([
      ["+", "cdn_arn", undefined, undefined],
      ["~", "bucket", '"prod-logs"', '"prod-logs-v2"'],
      ["-", "legacy_ip", '"10.0.1.5"', "null"],
    ]);
  });

  test("parses terraform apply with applied counts and Outputs section", () => {
    const res = finish(parseTerraform(L(APPLY_WITH_OUTPUTS), "terraform apply")) as TerraformPlan;
    expect(res?.kind).toBe("plan");
    expect(res.summary.applied).toEqual({ add: 1, change: 0, destroy: 0 });
    expect(res.appliedOutputs).toHaveLength(2);
    expect(res.appliedOutputs[0]).toMatchObject({ name: "bucket_name", value: '"prod-assets-123"', sensitive: false });
    expect(res.appliedOutputs[1]).toMatchObject({ name: "secret_token", value: "<sensitive>", sensitive: true });
  });

  test("parses terraform output including multi-line lists, maps and sensitive values", () => {
    const res = finish(parseTerraform(L(OUTPUTS), "terraform output")) as TerraformOutputs;
    expect(res?.kind).toBe("outputs");
    expect(res.entries.map((e) => [e.name, e.multiline, e.sensitive])).toEqual([
      ["api_url", false, false],
      ["bucket_name", false, false],
      ["db_password", false, true],
      ["port", false, false],
      ["subnets", true, false],
      ["vpc_config", true, false],
    ]);
    expect(res.entries[4].value).toContain('"subnet-222"');
  });

  test("captures warning and error diagnostics", () => {
    const res = finish(parseTerraform(L(DIAGNOSTIC_PLAN), "terraform apply")) as TerraformPlan;
    expect(res.diagnostics.map((d) => [d.level, d.summary])).toEqual([
      ["warning", "Value for undeclared variable"],
      ["error", "creating EC2 Instance: InsufficientInstanceCapacity"],
    ]);
  });

  test("handles heredoc inside a resource without breaking block end", () => {
    const hd = `
Terraform will perform the following actions:

  # aws_iam_policy.p will be created
  + resource "aws_iam_policy" "p" {
      + policy = <<-EOT
            {
              "Version": "2012-10-17"
            }
        EOT
    }

Plan: 1 to add, 0 to change, 0 to destroy.
`;
    const res = finish(parseTerraform(L(hd), "terraform plan")) as TerraformPlan;
    expect(res.resources).toHaveLength(1);
    expect(res.resources[0].changes.some((c) => (c.value ?? "").includes("2012-10-17"))).toBe(true);
  });

  test("returns undefined for plain errors, single raw outputs, and non-terraform text", () => {
    expect(finish(parseTerraform(L('╷\n│ Error: No configuration files\n╵'), "terraform plan"))).toBeUndefined();
    expect(finish(parseTerraform(L('"https://api.example.com"'), "terraform output api_url"))).toBeUndefined();
    expect(finish(parseTerraform(L("No changes. Your infrastructure matches the configuration."), "terraform plan"))).toBeUndefined();
    expect(finish(parseTerraform(L("Usage: terraform [global options] <subcommand>"), "terraform --help"))).toBeUndefined();
  });

  test("splitArrow ignores arrows inside quotes", () => {
    expect(splitArrow('"a -> b" -> "c -> d"')).toEqual(['"a -> b"', '"c -> d"']);
    expect(splitArrow('"just -> text"')).toBeUndefined();
  });

  test("looksLikeTerraform recognizes plan, refreshing, tofu, and output", () => {
    expect(looksLikeTerraform("terraform plan", L(PLAN), true)).toBe("plan");
    expect(looksLikeTerraform("tofu plan", L("OpenTofu will perform the following actions:"), true)).toBe("plan");
    expect(looksLikeTerraform("terraform output", L(OUTPUTS), true)).toBe("outputs");
    expect(looksLikeTerraform("terraform output -json", L('{"a": 1}'), true)).toBeUndefined();
    expect(looksLikeTerraform("terraform output -raw api_url", L("https://x"), true)).toBeUndefined();
  });
});
