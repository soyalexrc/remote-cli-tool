
# IIS Deploy CLI

Herramienta CLI para automatizar despliegues en IIS.

## Instalación

```bash
npm install -g @yourcompany/iis-deploy-cli
```

## Uso

```bash
# Deploy a staging
iis-deploy deploy --env staging

# Deploy a production con confirmación
iis-deploy deploy --env production

# Dry run (simular sin cambios)
iis-deploy deploy --env staging --dry-run

# Ver configuración
iis-deploy config

# Ver estado
iis-deploy status --env production
```

## Configuración

Edita `config/default.json` para configurar tus entornos.

## Requisitos

- Node.js 16+
- Acceso VPN al servidor Windows
- PowerShell Remoting habilitado en el servidor
