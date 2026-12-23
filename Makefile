APP := build/Relay.app
ifeq ($(shell uname),Darwin)
export CGO_CFLAGS := -O2 -g -mmacosx-version-min=14.0
export CGO_LDFLAGS := -O2 -g -mmacosx-version-min=14.0
endif


test-go:
	go test -race ./...

# The terminals once more, kept by the engine.
test-engine:
	RELAY_TEST_ENGINE=1 go test -race ./internal/term

.PHONY: test-go test-engine check-return dev-app help web run app next test check checks clean

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  \033[36m%-8s\033[0m %s\n", $$1, $$2}'

app/web/node_modules: app/web/package-lock.json
	cd app/web && npm ci --ignore-scripts
	@touch $@

web: app/web/node_modules ## Build the page
	cd app/web && npm run build

app: web ## Build the macOS app into build/
	rm -rf $(APP) && mkdir -p $(APP)/Contents/MacOS $(APP)/Contents/Resources
	go build -trimpath -ldflags="-w -s -X main.build=$$(git rev-parse --short HEAD)" -o $(APP)/Contents/MacOS/relay-engine ./cmd/relay-engine
	go build -tags production -trimpath -ldflags="-w -s -X main.version=$$(plutil -extract CFBundleShortVersionString raw app/macos/Info.plist) -X main.commit=$$(git rev-parse --short HEAD) $(EXTRA)" -o $(APP)/Contents/MacOS/relay ./app
	cp app/macos/Info.plist $(APP)/Contents/ && cp app/macos/icons.icns $(APP)/Contents/Resources/
	codesign --force --sign - $(APP)/Contents/MacOS/relay-engine
	codesign --force --sign - $(APP)

# Relay Next is the same code as an app of its own, with its own folders: ~/.config/relay-next and ~/.ssh/relay-next.d.
NEXT := build/Relay Next.app
next: ## Build "Relay Next", which runs beside Relay with a copy of its data
	$(MAKE) app APP=build/next/Relay.app EXTRA="-X 'main.name=Relay Next' -X github.com/poppyszn/relay-ssh/internal/paths.Name=relay-next"
	plutil -replace CFBundleName -string "Relay Next" build/next/Relay.app/Contents/Info.plist
	plutil -replace CFBundleIdentifier -string io.github.poppyszn.relay.next build/next/Relay.app/Contents/Info.plist
	codesign --force --sign - build/next/Relay.app
	rm -rf "$(NEXT)" && mv build/next/Relay.app "$(NEXT)" # not written over: an engine may be running from it

run: app ## Build the app and open it
	open -n $(APP)

test: ## Run the Go and page tests
	@$(MAKE) -j2 test-go test-engine
	cd app/web && npm test

check: web ## The gate before any "done": format, vet, types, rules, tests
	@out=$$(gofmt -l app cmd internal); [ -z "$$out" ] || { echo "unformatted: $$out"; exit 1; }
	go vet ./... && go vet -tags dev ./app
	./scripts/guardrails.sh
	cd app/web && npm run check
	$(MAKE) test

IN_HOME = PATH="$(CURDIR)/app/testdata/bin:$$PATH" RELAY_SSH_HOME=$(CURDIR)/build/home HISTFILE=$(CURDIR)/build/home/history RELAY_TOOLS_SHELL=$(CURDIR)/app/testdata/bin/login-shell

checks: dev-app ## Drive the real window and shell; make checks ONLY=find,tabs
	$(IN_HOME) RELAY_CHECKS=$(or $(ONLY),all) ./build/relay-dev | tee build/checks.txt; grep -q "DONE all passed" build/checks.txt
	@[ -n "$(ONLY)" ] || $(MAKE) check-return

check-return: dev-app ## Quit with things running, open again, and find them there
	$(IN_HOME) RELAY_CHECKS=leave ./build/relay-dev | tee build/checks.txt; grep -q "DONE left" build/checks.txt
	$(IN_HOME) RELAY_CHECKS=return ./build/relay-dev | tee build/checks.txt; grep -q "DONE all passed" build/checks.txt

dev-app: app/web/node_modules
	cd app/web && npx vite build --mode dev --logLevel warn
	go build -o build/relay-engine ./cmd/relay-engine
	go build -tags production,dev -o build/relay-dev ./app
	@pkill -f "$(CURDIR)/build/relay-[e]ngine " || true # of an earlier check, with nothing left to go back to
	@rm -rf build/home && cp -R app/testdata/home build/home

clean: ## Remove build output
	rm -rf build app/web/dist/*

.DEFAULT_GOAL := help
