.PHONY: sync dev build preview test lint format format-check typecheck check e2e clean update-skills

sync:
	npm install

dev:
	npm run dev

build:
	npm run build

preview:
	npm run preview

test:
	npm test

lint:
	npm run lint

format:
	npm run format

format-check:
	npm run format:check

typecheck:
	npm run typecheck

# Full local gate: everything CI runs.
check: format-check lint typecheck build test

# The page in a real browser, against the build. Needs: npx playwright install chromium
e2e: build
	npm run test:e2e

clean:
	rm -rf dist node_modules mcp/dist mcp/LICENSE public/numerador-facturas.mcpb

update-skills:
	git subtree pull --prefix .claude/skills https://github.com/nuncaeslupus/my-skills.git main --squash
