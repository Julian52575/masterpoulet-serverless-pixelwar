# GKE â€” DEV et PROD

## Deployment update - 2026-12-05

DEV and PROD GKE infrastructure is deployed.
Each cluster has one e2-small system node and 1-3 e2-standard-2 workers.
ARC is configured for 0-3 ephemeral runners.
Two parallel ARC jobs passed on DEV and PROD.
Worker scale-to-zero remains disabled.
DEV legacy DNS is retired. Fresh PROD uses Cloud DNS.
Earlier dated reports are historical.

DEV: https://github.com/Julian52575/masterpoulet-serverless-pixelwar/actions/runs/47436481716
PROD: https://github.com/Julian52575/masterpoulet-serverless-pixelwar/actions/runs/47444283126

[Ã‰tat rÃ©el et capacitÃ©](CLOUD-DNS-VALIDATION.md) Â· [Commandes Terraform](MIGRATION.md) Â· [ARC](../runners/README.md)

## Architecture

MÃªme module pour les deux environnements, sans wrapper ni script de dÃ©ploiement.

| Ã‰lÃ©ment | Cible commune | DEV rÃ©ellement appliquÃ© |
| --- | --- | --- |
| Pools | exactement system et github-runners | 2 pools |
| system | 1 e2-small permanent | conforme |
| github-runners | e2-standard-2, 0â€“3 | **1â€“3**, protection de capacitÃ© |
| Disques | 30 Go pd-standard | conforme |
| DNS | Cloud DNS, CLUSTER_SCOPE | nÅ“uds migrÃ©s et DNS validÃ© |
| ARC | minRunners=0, maxRunners=3 | conforme |
| Collecte ARC | 60s, deux cibles | conforme |

DEV : masterpoulet-dev, europe-west1-b, bucket masterpoulet_bucket, prÃ©fixe gke/dev.
PROD : masterpoulet-prod, europe-west3-b, bucket masterpoulet_prod_bucket, prÃ©fixe gke/prod.
Workspace default dans les deux cas. PROD est absent : aucun apply ni reconstruction.
Son prochain dÃ©ploiement nÃ©cessite d'abord les prÃ©requis foundation existants
(VPC et sous-rÃ©seau) et une qualification de capacitÃ© ; ce dossier ne les recrÃ©e pas.

## Audit individuel et budget e2-small

AprÃ¨s migration, l'allocatable rÃ©el reste 940m / 1 358,35 MiB. Tous les pods
permanents sont sur Small : requests 681m / 1 330,13 MiB, marge **28,22 MiB**.
L'Event Exporter est disponible, mais sa nouvelle rÃ©plique reste Pending.
Son rollout requiert 100 MiB supplÃ©mentaires : dÃ©ficit **71,78 MiB** avec
les deux agents Konnectivity actuellement prÃ©sents. L'ancien scÃ©nario Ã©
un seul agent manquait dÃ©jÃ  de 11,78 MiB. Aucun des deux ne qualifie le Small.

La prÃ©condition e2_small_capacity_verified=false interdit donc le minimum zÃ©ro.
DEV conserve min=1 dans dev.tfvars pour que les commandes natives fonctionnent
sans override. PROD conserve la cible min=0, protÃ©gÃ©e par la mÃªme prÃ©condition.
Ne passer Ã  true qu'aprÃ¨s mesures des pics, rollouts et rÃ©veil depuis zÃ©ro.
Le profil [Medium](profiles/e2-medium.tfvars) reste un secours non sÃ©lectionnÃ©,
Ã© supprimer uniquement aprÃ¨s qualification rÃ©elle ; aucun e2-medium n'est appliquÃ©.

## Optimisations et prÃ©servation

CSI Filestore/PD inutilisÃ©s, NodeLocal DNSCache et HTTP Load Balancing sont
dÃ©sactivÃ©s. Cloud DNS retire les pods kube-dns/autoscaler : gain de 130m et
125 MiB de requests. Les Deployments et leurs templates restent conservÃ©s.
L'arrÃªt des replicas est une opÃ©ration [documentÃ©e par GKE](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/cloud-dns).

Managed Prometheus, kube-state-metrics, les deux cibles ARC, logs SYSTEM_COMPONENTS
et WORKLOADS, IAM/WIF et sÃ©curitÃ© rÃ©seau restent en place. Aucun rÃ©glage de
requests des composants GKE managÃ©s. Les rÃ©servations systÃ¨me ne sont pas
rÃ©ductibles sous leur dÃ©faut [supportÃ©](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/node-system-config).
Les [coÃ»ts dÃ©taillÃ©s](COSTS-2026-12-04.md) restent une estimation, pas une facture.

## Diagnostic Kubernetes

Utiliser le contexte explicite fourni par terraform output et un kubeconfig
avec authentification exec GKE. Unauthorized/Forbidden concerne l'identitÃ©
ou IAM/RBAC ; un timeout nÃ©cessite aussi de vÃ©rifier la connectivitÃ© et les agents.
Le provider runners utilise kubeconfig_path, pas seulement KUBECONFIG.

## Erreur node_locations

Le cluster est zonal : location=var.zone. Les pools utilisent node_locations=[var.zone].
Ne pas ajouter une seconde zone pour corriger une erreur du provider.

Les rapports E2-SMALL-VALIDATION.md et VALIDATION-2026-12-04.md sont historiques.
Le [rapport Cloud DNS](CLOUD-DNS-VALIDATION.md) est la rÃ©fÃ©rence actuelle.
