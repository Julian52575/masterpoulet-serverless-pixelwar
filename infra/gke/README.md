# GKE — DEV et PROD

[État réel et capacité](CLOUD-DNS-VALIDATION.md) · [Commandes Terraform](MIGRATION.md) · [ARC](../runners/README.md)

## Architecture

Même module pour les deux environnements, sans wrapper ni script de déploiement.

| Élément | Cible commune | DEV réellement appliqué |
| --- | --- | --- |
| Pools | exactement system et github-runners | 2 pools |
| system | 1 e2-small permanent | conforme |
| github-runners | e2-standard-2, 0–3 | **1–3**, protection de capacité |
| Disques | 30 Go pd-standard | conforme |
| DNS | Cloud DNS, CLUSTER_SCOPE | nœuds migrés et DNS validé |
| ARC | minRunners=0, maxRunners=3 | conforme |
| Collecte ARC | 60s, deux cibles | conforme |

DEV : masterpoulet-dev, europe-west1-b, bucket masterpoulet_bucket, préfixe gke/dev.
PROD : masterpoulet-prod, europe-west3-b, bucket masterpoulet_prod_bucket, préfixe gke/prod.
Workspace default dans les deux cas. PROD est absent : aucun apply ni reconstruction.
Son prochain déploiement nécessite d'abord les prérequis foundation existants
(VPC et sous-réseau) et une qualification de capacité ; ce dossier ne les recrée pas.

## Audit individuel et budget e2-small

Après migration, l'allocatable réel reste 940m / 1 358,35 MiB. Tous les pods
permanents sont sur Small : requests 681m / 1 330,13 MiB, marge **28,22 MiB**.
L'Event Exporter est disponible, mais sa nouvelle réplique reste Pending.
Son rollout requiert 100 MiB supplémentaires : déficit **71,78 MiB** avec
les deux agents Konnectivity actuellement présents. L'ancien scénario é
un seul agent manquait déjà de 11,78 MiB. Aucun des deux ne qualifie le Small.

La précondition e2_small_capacity_verified=false interdit donc le minimum zéro.
DEV conserve min=1 dans dev.tfvars pour que les commandes natives fonctionnent
sans override. PROD conserve la cible min=0, protégée par la même précondition.
Ne passer à true qu'après mesures des pics, rollouts et réveil depuis zéro.
Le profil [Medium](profiles/e2-medium.tfvars) reste un secours non sélectionné,
é supprimer uniquement après qualification réelle ; aucun e2-medium n'est appliqué.

## Optimisations et préservation

CSI Filestore/PD inutilisés, NodeLocal DNSCache et HTTP Load Balancing sont
désactivés. Cloud DNS retire les pods kube-dns/autoscaler : gain de 130m et
125 MiB de requests. Les Deployments et leurs templates restent conservés.
L'arrêt des replicas est une opération [documentée par GKE](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/cloud-dns).

Managed Prometheus, kube-state-metrics, les deux cibles ARC, logs SYSTEM_COMPONENTS
et WORKLOADS, IAM/WIF et sécurité réseau restent en place. Aucun réglage de
requests des composants GKE managés. Les réservations système ne sont pas
réductibles sous leur défaut [supporté](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/node-system-config).
Les [coûts détaillés](COSTS-2026-12-04.md) restent une estimation, pas une facture.

## Diagnostic Kubernetes

Utiliser le contexte explicite fourni par terraform output et un kubeconfig
avec authentification exec GKE. Unauthorized/Forbidden concerne l'identité
ou IAM/RBAC ; un timeout nécessite aussi de vérifier la connectivité et les agents.
Le provider runners utilise kubeconfig_path, pas seulement KUBECONFIG.

## Erreur node_locations

Le cluster est zonal : location=var.zone. Les pools utilisent node_locations=[var.zone].
Ne pas ajouter une seconde zone pour corriger une erreur du provider.

Les rapports E2-SMALL-VALIDATION.md et VALIDATION-2026-12-04.md sont historiques.
Le [rapport Cloud DNS](CLOUD-DNS-VALIDATION.md) est la référence actuelle.
