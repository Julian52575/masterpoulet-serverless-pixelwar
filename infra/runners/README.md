# ARC Ã¢â‚¬â€ runners ÃƒÂ  la demande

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

[Ãƒâ€°tat rÃƒÂ©el DEV](../gke/CLOUD-DNS-VALIDATION.md) Ã‚Â· [Commandes natives](../gke/MIGRATION.md)

## Configuration

Charts officiels GitHub 0.15.0. Trois releases sont conservÃƒÂ©es : arc,
le scale set et arc-metrics. Aucun workflow CI/CD n'est modifiÃƒÂ©.

| Ãƒâ€°lÃƒÂ©ment | Placement | Requests CPU / RAM | Limites CPU / RAM |
| --- | --- | --- | --- |
| Controller | workload=system | 25m / 64Mi | 500m / 256Mi |
| Listener | workload=system | 10m / 32Mi | 500m / 256Mi |
| Runner | workload=worker et pool github-runners | 500m / 512Mi | 1 / 1Gi |

minRunners=0 et maxRunners=3. Seuls les runners tolÃƒÂ¨rent workload=worker:NoSchedule.
L'image ghcr.io/actions/actions-runner:2.338.2 et les requests/limites de stockage
ÃƒÂ©phÃƒÂ©mÃƒÂ¨re 2Gi/6Gi prÃƒÂ©servent le correctif des builds de l'ÃƒÂ©quipe.

| Environnement | Release / label GitHub | Backend |
| --- | --- | --- |
| DEV | masterpoulet-dev-gke | masterpoulet_bucket, runners/dev |
| PROD | masterpoulet-prod-gke | masterpoulet_prod_bucket, runners/prod |

Namespace controller : arc-systems ; service account : arc-controller.
Namespace runners : arc-runners. Le Secret existant arc-rw (clÃƒÂ© github_token)
reste externe ÃƒÂ  Terraform : seule sa rÃƒÂ©fÃƒÂ©rence est utilisÃƒÂ©e. Pour un futur
cluster neuf, le namespace runners et ce Secret doivent exister avant ce stack.
Leur contenu n'est jamais lu ni enregistrÃƒÂ© dans le state par ce module.

Les endpoints controller/listener restent sur 8080, avec les deux PodMonitoring.
La collecte approuvÃƒÂ©e de 60s conserve toutes les mÃƒÂ©triques et divise par deux
le nombre de scrapes par rapport ÃƒÂ  30s. Managed Prometheus et kube-state-metrics
restent gÃƒÂ©rÃƒÂ©s par GKE. Aucun dashboard ni log n'est supprimÃƒÂ©.

## DNS et cycle de vie Terraform

Le provider hashicorp-oss/kubectl 0.1.14 est verrouillÃƒÂ©. Il applique uniquement
spec.replicas sur les deux Deployments GKE et la clÃƒÂ© linear du ConfigMap ;
il n'adopte pas leurs templates. delete.skip=true conserve les objets et
la clÃƒÂ© lors d'un terraform destroy. Le bloc removed transfÃƒÂ¨re l'ancienne
ressource de donnÃƒÂ©es ConfigMap sans aucune suppression distante.
Cette protection remplace le blocage prevent_destroy par la conservation rÃƒÂ©elle
ÃƒÂ© la destruction du stack. Aucun script, import manuel ou override requis.

retire_kube_dns=true exige cloud_dns_nodes_verified=true : vÃƒÂ©rifier les nÃ…â€œuds
et la rÃƒÂ©solution avant de renseigner ces valeurs dans le tfvars concernÃƒÂ©.
DEV les a validÃƒÂ©es et persistÃƒÂ©es. PROD conserve les valeurs de migration prudentes.
Pour revenir ÃƒÂ  kube-dns, restaurer d'abord les replicas via Terraform et leur
politique enregistrÃƒÂ©e, puis migrer les nÃ…â€œuds ; voir la procÃƒÂ©dure GKE.

## Ãƒâ€°tat de validation

DEV : controller et listener prÃƒÂªts sur Small, ARC 0Ã¢â‚¬â€œ3 appliquÃƒÂ©, aucun runner
au repos. DNS interne et GitHub/GHCR/HTTPS validÃƒÂ©s sur les deux pools aprÃƒÂ¨s
arrÃƒÂªt du DNS historique. Les tests GitHub prÃƒÂ©cÃƒÂ©dents (36s, deux jobs 37s)
et le scale-down 2Ã¢â€ â€™1 ne sont pas relancÃƒÂ©s. La nouvelle borne 3 n'a pas ÃƒÂ©tÃƒÂ©
ÃƒÂ©prouvÃƒÂ©e par trois jobs simultanÃƒÂ©s.

Workers : min=1/max=3, pas de scale-to-zero validÃƒÂ©. La capacitÃƒÂ© de rollout
bloque la qualification Small ; ne pas masquer ce blocage en rÃƒÂ©duisant les
requests GKE ou en dÃƒÂ©clarant la capacitÃƒÂ© vÃƒÂ©rifiÃƒÂ©e. PROD n'est pas dÃƒÂ©ployÃƒÂ©.


## CI/CD deployment

Use the existing Terraform Deploy Runner workflow.
It preserves the GKE-before-ARC order and WIF authentication.
For plans, arc_bootstrap.py runs in credentials-only mode.
For approved applies, the existing workflow manages ARC authentication.
The CI uses credentials-only and never creates the ARC Secret.
The original watchdog smoke test is retained.
The parallel smoke test is available separately.