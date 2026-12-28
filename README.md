# Workroom

[简体中文](README.zh-CN.md)

Workroom is a self-hosted web application for managing projects and tasks.

**Staging only.** Workroom has no production sign-off. Corporate TLS, browser workflows and recovery still need site-specific validation.

## Choose an installation

- [Company staging installation](deploy/company/README.md) uses the clean archive from an independently approved tagged release. The guide covers private routing, first-time bootstrap, validation, backups and upgrades.
- [Seeded demo installation](deploy/demo/README.md) runs a disposable localhost environment with fictional data. Use a separate demo host or VM if the pilot is already running.

The [release guide](RELEASE.md) explains how to assemble both kits from the same reviewed commit and verify their contents and checksums.

## Local development

The [local authentication pilot](pilot/README.md) is a separate setup for one operator on a trusted development machine.
