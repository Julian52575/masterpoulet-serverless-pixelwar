# Opérations Terraform natives

[État réel et blocages](CLOUD-DNS-VALIDATION.md). DEV est déjà migré : ne pas
rejouer la création des pools, l'activation Cloud DNS ou l'upgrade 1.36.5.
Aucun wrapper ni script supplémentaire. Terraform >=1.7, identités Google
valides et kubeconfig GKE avec authentification exec sont des prérequis.
Ne jamais appliquer un ancien plan après l'échec d'un nouveau plan.

## DEV : plan et apply

Depuis la racine, sans TF_DATA_DIR imposé :

```powershell
terraform -chdir=infra/gke init -reconfigure -backend-config=backends/dev.hcl
terraform -chdir=infra/gke plan -var-file=dev.tfvars -out=dev.tfplan
terraform -chdir=infra/gke apply dev.tfplan
terraform -chdir=infra/runners init -reconfigure -backend-config=backends/dev.hcl
terraform -chdir=infra/runners plan -var-file=dev.tfvars -out=dev.tfplan
terraform -chdir=infra/runners apply dev.tfplan
```

Relire chaque plan avant son apply : aucun remplacement de cluster ni changement
hors périmètre. Vérifier bucket masterpoulet_bucket, préfixes gke/dev et runners/dev,
workspace default. Le kubeconfig doit contenir le contexte DEV explicite.

Les tfvars DEV persistés gardent system Small, workers **1–3**, ARC **0–3** et
le DNS historique arrêté. Aucun override de migration n'est nécessaire.

## Qualification avant zéro

Le Small n'est pas qualifié : 28,22 MiB de marge de requests, Event Exporter
disponible mais rollout bloqué (100 MiB supplémentaires requis).
Conserver e2_small_capacity_verified=false et workers min=1.
Après résolution supportée du déficit seulement : mesurer allocatable, pics,
rollouts, tous les pods permanents sur Small, puis réveil ARC depuis zéro et
retour automatique à zéro. Modifier alors dev.tfvars (min=0 et certification),
relire le plan complet, appliquer, puis retirer le profil Medium et les
réglages devenus inutiles. Ne jamais certifier pour contourner la précondition.

## Rollback sans recréer le cluster

Revalider d'abord la capacité : restaurer les pods DNS dépasse le budget Small
actuel. Ne pas engager la migration inverse avec un DNS historique Pending.
Avant toute migration inverse de nœuds, remettre retire_kube_dns=false dans
le tfvars runners, restaurer si nécessaire dns_autoscaler_linear_override
avec le JSON précédemment relevé, puis plan/apply runners. Attendre le DNS
historique disponible. Ensuite seulement préparer le passage du cluster é
kube-dns et la rotation des nœuds, selon la [procédure GKE](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/cloud-dns).
Le domaine cluster.local et CLUSTER_SCOPE sont conservés.

## Destruction volontaire ultérieure

Aucune destruction n'est autorisée dans cette session. Pour une suppression
future explicitement décidée, l'ordre reste runners puis gke, avec revue du plan
et le backend du bon environnement :

```powershell
terraform -chdir=infra/runners destroy -var-file=dev.tfvars
terraform -chdir=infra/gke destroy -var-file=dev.tfvars
```

Les ressources DNS GKE sont conservées par le provider lors du destroy runners.
Le cluster doit rester accessible jusqu'é la fin des opérations runners.
La protection de suppression PROD reste active ; une décision distincte et une
modification de configuration revue sont nécessaires avant toute suppression.
Ne pas retirer des ressources du state à la main ni utiliser de ciblage pour
contourner une protection. Foundation et bootstrap ne sont pas concernés ici.

## 10. PROD : lecture seule tant que les ressources sont absentes

Aucun apply PROD. Le plan réel GKE s'arrête sur le VPC absent ; aucun cluster,
réseau ou nœud n'est recréé. Les mêmes modules et optimisations sont préparés.
La cible workers 0–3 reste protégée par la qualification Small non acquise.
Un prochain déploiement devra d'abord satisfaire foundation et les prérequis
ARC, vérifier le DNS du nouveau cluster puis renseigner les confirmations
DNS dans prod.tfvars. Ne pas réutiliser un kubeconfig ou state DEV pour PROD.
