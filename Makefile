# Rapport Sanger — Makefile
#
#   make dev        lance l'application (mode développement)
#   make run        identique à `make dev`
#   make test       tests Rust
#   make build      binaire Linux (release)
#   make bundle     paquet Linux .deb/.AppImage (nécessite tauri-cli)
#   make build-win  exécutable Windows .exe
#   make bundle-win installateur Windows NSIS (cross-compilation)
#
# Sous Linux, la compilation Windows demande mingw-w64, NSIS et la cible
# Rust x86_64-pc-windows-gnu (voir `make setup`).

SHELL := /bin/bash

CARGO       ?= cargo
RUSTUP      ?= rustup
APP_DIR     := src-tauri
BIN_NAME    := rapport-sanger
DEV_PORT    ?= 1420
DEV_URL     := http://127.0.0.1:$(DEV_PORT)
WEBKIT_SYSROOT := $(CURDIR)/.toolchain/webkit2gtk-sysroot
ifneq ($(wildcard $(WEBKIT_SYSROOT)/usr/lib64/pkgconfig),)
export PKG_CONFIG_PATH := $(WEBKIT_SYSROOT)/usr/lib64/pkgconfig$(if $(PKG_CONFIG_PATH),:$(PKG_CONFIG_PATH))
endif

WINDOWS_TARGET ?= x86_64-pc-windows-msvc
MINGW_CC    ?= x86_64-w64-mingw32-gcc
TOOLCHAIN_DIR := $(CURDIR)/.toolchain/llvm-mingw
USER_CARGO    := $(HOME)/.cargo/bin/cargo
XWIN          := $(CURDIR)/.tauri-bin/cargo-xwin

.DEFAULT_GOAL := help

.PHONY: help run dev test build bundle build-win bundle-win setup-win setup clean

help: ## Affiche cette aide
	@echo "Rapport Sanger"
	@echo
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

run: ## Lance l'app avec rechargement à chaud du frontend
	@server=; \
	if curl -sf $(DEV_URL)/__version >/dev/null 2>&1; then \
		echo "Serveur de dev déjà actif sur $(DEV_URL) — réutilisation."; \
	else \
		python3 scripts/dev-server.py --port $(DEV_PORT) --root src > /tmp/rapport-sanger-dev-server.log 2>&1 & \
		server=$$!; \
		for _ in $$(seq 1 50); do curl -sf $(DEV_URL)/__version >/dev/null 2>&1 && break; sleep 0.1; done; \
	fi; \
	if ! curl -sf $(DEV_URL)/__version >/dev/null 2>&1; then \
		echo "Serveur de dev indisponible (voir /tmp/rapport-sanger-dev-server.log)"; \
		[ -n "$$server" ] && kill $$server 2>/dev/null; exit 1; \
	fi; \
	trap '[ -n "$$server" ] && kill $$server 2>/dev/null' EXIT INT TERM; \
	echo "Frontend en direct : $(DEV_URL) (rechargement automatique)"; \
	cd $(APP_DIR) && $(CARGO) run --no-default-features; \
	rc=$$?; [ -n "$$server" ] && kill $$server 2>/dev/null; exit $$rc

dev: run  ## Alias de `run`

test: ## Lance les tests Rust
	cd $(APP_DIR) && $(CARGO) test

build: ## Compile le binaire Linux en release
	cd $(APP_DIR) && $(CARGO) build --release --features custom-protocol
	@echo "Binaire : $(APP_DIR)/target/release/$(BIN_NAME)"

bundle: ## Paquet Linux (.deb/.AppImage) via tauri-cli
	@$(CARGO) tauri --version >/dev/null 2>&1 \
		|| { echo "tauri-cli manquant : make setup"; exit 1; }
	cd $(APP_DIR) && $(CARGO) tauri build --features custom-protocol

setup-win: ## Installe le toolchain Windows (rustup + llvm-mingw, sans root)
	./scripts/setup-windows-toolchain.sh

build-win: ## Compile l'exécutable Windows (.exe, cible MSVC via cargo-xwin)
ifeq ($(OS),Windows_NT)
	cd $(APP_DIR) && $(CARGO) build --release --features custom-protocol
	./scripts/package-windows.sh msvc-x86_64
else
	@if [ ! -x "$(XWIN)" ] || [ ! -x "$(TOOLCHAIN_DIR)/bin/lld-link" ]; then \
		echo "Toolchain Windows absent, installation dans .toolchain/ ..."; \
		./scripts/setup-windows-toolchain.sh || exit 1; \
	fi; \
	export PATH="$(TOOLCHAIN_DIR)/bin:$(HOME)/.cargo/bin:$$PATH"; \
	export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS="-C link-arg=/ignore:4099"; \
	cd $(APP_DIR) && $(HOME)/.cargo/bin/cargo xwin build \
		--release --features custom-protocol --target $(WINDOWS_TARGET)
	./scripts/package-windows.sh $(WINDOWS_TARGET)
endif

bundle-win: ## Installateur Windows NSIS (cible MSVC, nécessite tauri-cli)
ifeq ($(OS),Windows_NT)
	@$(CARGO) tauri --version >/dev/null 2>&1 \
		|| { echo "tauri-cli manquant : make setup"; exit 1; }
	cd $(APP_DIR) && $(CARGO) tauri build --features custom-protocol
else
	@$(HOME)/.cargo/bin/cargo tauri --version >/dev/null 2>&1 \
		|| { echo "tauri-cli manquant : make setup"; exit 1; }
	@[ -x "$(XWIN)" ] || ./scripts/setup-windows-toolchain.sh
	export PATH="$(TOOLCHAIN_DIR)/bin:$(HOME)/.cargo/bin:$$PATH"; \
	export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS="-C link-arg=/ignore:4099"; \
	cd $(APP_DIR) && $(HOME)/.cargo/bin/cargo tauri build \
		--features custom-protocol \
		--target $(WINDOWS_TARGET) \
		--runner "$(CURDIR)/.tauri-bin/cargo-xwin" \
		--bundles nsis
endif

setup: ## Installe tauri-cli (paquets Linux/Windows) et le toolchain Windows
	$(CARGO) install tauri-cli --version "^2" --locked
	./scripts/setup-windows-toolchain.sh

clean: ## Supprime les artefacts de compilation
	cd $(APP_DIR) && $(CARGO) clean
