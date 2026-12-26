from setuptools import setup, find_packages
setup(
    name="kernova",
    version="0.1.0",
    packages=find_packages(),
    install_requires=["httpx>=0.24.0"],
    python_requires=">=3.9",
    description="Kernova Python SDK — HTTP client for the Kernova AI agent platform",
    author="Kernova",
    url="https://docs-app.kernova.site",
    project_urls={
        "Documentation": "https://docs-app.kernova.site/guides/gateway-api/",
        "Source": "https://github.com/GodwinAdu/kernova",
    },
)
